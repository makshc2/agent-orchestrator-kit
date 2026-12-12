import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workflow } from './factory-workflow.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const count = value => Number.isSafeInteger(value) && value >= 0;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const meters = ['tokens', 'costMicros'];

function limitsFrom(file) {
  const input = read(file);
  if (!count(input?.repairs) || Object.keys(input).some(k => !['repairs', ...meters].includes(k))) {
    throw Error('Invalid limits');
  }
  const limits = { repairs: input.repairs };
  for (const key of meters) {
    if (Object.hasOwn(input, key)) {
      if (!count(input[key]) || !input[key]) throw Error('Invalid cap');
      limits[key] = input[key];
    }
  }
  return limits;
}

function save(file, state) {
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(state) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
}

function loadRun(file, binding, limits) {
  const run = read(file);
  const phases = ['uncertain', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
  if (!phases.includes(run?.phase) || !count(run.repairs) || run.repairs > limits.repairs
      || (run.planningRepairs !== undefined && (!count(run.planningRepairs) || run.planningRepairs > 2))
      || !run.usage || Object.keys(run.usage).length !== 2
      || meters.some(key => run.usage[key] !== null && !count(run.usage[key]))) {
    throw Error('Invalid checkpoint');
  }
  if (run.binding !== binding) throw Error('Binding changed');
  if (run.phase === 'uncertain') {
    if (!['Architect', 'Implementer', 'Reviewer'].includes(run.reserved)) throw Error('Invalid checkpoint');
    return run;
  }
  if (run.reserved !== undefined || !text(run.previous, 4096)) throw Error('Invalid checkpoint');
  if (run.phase === 'review' || run.phase === 'planning-blocked') {
    if (run.plan || run.repairs || run.implementer) throw Error('Invalid planning checkpoint');
  } else if (run.phase !== 'budget' && (!text(run.plan?.digest, 128)
      || !count(run.plan.startedAt) || !text(run.implementer, 128))) {
    throw Error('Invalid code checkpoint');
  }
  return run;
}

function dispatch(cwd, adapter, request, timeout) {
  const child = spawnSync(process.execPath, [adapter], {
    cwd, input: JSON.stringify(request), encoding: 'utf8', timeout,
    maxBuffer: 64 * 1024, killSignal: 'SIGKILL', shell: false,
  });
  if (child.error || child.status !== 0) throw Error('Adapter did not finish');
  const reply = JSON.parse(child.stdout);
  if (!text(reply?.agent, 128) || !text(reply.summary, 4096)
      || meters.some(key => reply[key] !== null && !count(reply[key]))) {
    throw Error('Invalid reply');
  }
  return reply;
}

function result(phase, usage, next) {
  return { phase, usage, next };
}

function allowance(limits, run) {
  const remaining = { repairs: limits.repairs - run.repairs };
  for (const key of meters) {
    if (limits[key] === undefined) continue;
    if (run.usage[key] === null || run.usage[key] >= limits[key]) return null;
    remaining[key] = limits[key] - run.usage[key];
  }
  return remaining;
}

function account(usage, reply) {
  const totals = {};
  for (const key of meters) {
    const sum = usage[key] === null || reply[key] === null ? null : usage[key] + reply[key];
    if (sum !== null && !count(sum)) throw Error('Usage overflow');
    totals[key] = sum;
  }
  return totals;
}

function checkTier1(cwd, name) {
  return spawnSync(process.execPath, [
    join(root, 'bin/agent-orchestrator.js'), 'gate-check', '--review', name, '--json',
  ], {
    cwd, shell: false, timeout: 90000, killSignal: 'SIGKILL', maxBuffer: 65536,
    // Tier 1 reads the first validation line. Keep npm notices from masking it.
    env: { ...process.env, npm_config_offline: 'true', npm_config_loglevel: 'error',
      OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1' },
  });
}

// Empty feedback means green. Null means the complete report cannot be trusted.
function planningFeedback(checkPlan, cwd, name) {
  try {
    const { status, error, signal, stdout, stderr = '' } = checkPlan(cwd, name);
    if (error || signal || Buffer.byteLength(stdout) > 65536 || Buffer.byteLength(stderr) > 65536) return null;
    const { pass, errors } = JSON.parse(typeof stdout === 'string' ? stdout : new TextDecoder('utf8', { fatal: true }).decode(stdout));
    if (!Array.isArray(errors)) return null;
    if (status === 0 && pass === true && !errors.length) return '';
    if (status !== 1 || pass !== false || !errors.length) return null;
    const findings = [];
    for (const item of errors) {
      if (typeof item !== 'string') return null;
      const finding = item.replace(/\x1b\[[0-9;]*m/g, '').replace(/\r\n/g, '\n').replace(/\t/g, ' ');
      if (/[\x00-\x09\x0b-\x1f\x7f-\x9f\p{Cf}\p{Cs}]/u.test(finding) || !finding.trim()) return null;
      const detail = finding.trim();
      if (/^projected main specs: (could not validate|OpenSpec (validation did not return|exited unsuccessfully))/i.test(detail)
          || (/^openspec validate/i.test(detail) && detail !== "openspec validate --strict failed: Change '" + name + "' has issues")) return null;
      findings.push(detail);
    }
    const feedback = findings.join('\n');
    return text(feedback, 4096) ? feedback : null;
  } catch {
    return null;
  }
}

function advance(run, role, reply, limits) {
  if (role === 'Implementer') {
    run.implementer = reply.agent.trim();
    return 'Reviewer';
  }
  if (reply.agent.trim() === run.implementer) return 'blocked';
  if (reply.verdict === 'APPROVE') return 'verify';
  if (reply.verdict !== 'REQUEST CHANGES') throw Error('Missing verdict');
  if (run.repairs === limits.repairs) return 'blocked';
  run.repairs++;
  return 'Implementer';
}

function handoff(run, name, tier) {
  const next = {
    review: '/opsx:review ' + name,
    verify: 'node scripts/factory-workflow.mjs verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
    uncertain: 'Inspect reserved launch without replay',
    'planning-blocked': 'Inspect local Tier 1 validation and planning attempts',
    blocked: 'Inspect reviewer identity or exhausted repair allowance',
    budget: 'Inspect usage limits before further work',
  };
  return result(run.phase, run.usage, next[run.phase]);
}

export function runAgents(argv, { cwd = root, timeout = 300000, start = workflow, checkPlan = checkTier1 } = {}) {
  const [command, name, adapter, config] = argv;
  if (argv.length !== 4 || command !== 'run' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)
      || name.length > 100 || name === 'archive' || !isAbsolute(adapter) || !adapter.endsWith('.mjs')) {
    throw Error('Invalid arguments');
  }
  const dir = join(cwd, '.agents/factory');
  const intakeFile = join(dir, 'workflows', name + '.json');
  const file = join(dir, 'agents', name + '.json');
  const { identity, tier, phase } = read(intakeFile);
  if (!['Standard', 'Strict'].includes(tier) || !text(identity, 65536)) throw Error('Invalid intake');
  const limits = limitsFrom(config);
  const fingerprint = () => {
    const intake = read(intakeFile);
    return hash(JSON.stringify([name, intake.identity, intake.tier, adapter, hash(readFileSync(adapter)), limitsFrom(config)]));
  };
  const binding = fingerprint();
  const state = existsSync(file) ? loadRun(file, binding, limits) : null;
  if (!state && phase !== 'proposal') throw Error('Expected proposal intake');
  const run = state ?? {
    binding, phase: 'Architect', usage: { tokens: 0, costMicros: 0 }, previous: null, repairs: 0, planningRepairs: 0,
  };
  mkdirSync(join(dir, 'agents'), { recursive: true, mode: 0o700 });

  let feedback;
  while (['Architect', 'review', 'Implementer', 'Reviewer'].includes(run.phase)) {
    const role = run.phase === 'review' ? 'Implementer' : run.phase;
    const remaining = allowance(limits, run);
    if (!remaining) {
      run.phase = 'budget';
      save(file, run);
      break;
    }
    if (role !== 'Architect') {
      let gate;
      try {
        gate = start(['start', name], { cwd });
      } catch {
        return result('blocked', run.usage, 'Check specification review and workflow start');
      }
      const plan = read(intakeFile).run;
      if (gate.failed || gate.phase !== 'apply' || !plan?.digest || !count(plan.startedAt)) {
        return result('blocked', run.usage, 'Check reviewed workflow start');
      }
      if (run.plan && (run.plan.digest !== plan.digest || run.plan.startedAt !== plan.startedAt)) {
        return result('blocked', run.usage, 'Inspect changed plan before continuing');
      }
      run.plan = { digest: plan.digest, startedAt: plan.startedAt };
    }
    if (fingerprint() !== binding) throw Error('Binding changed');
    // Only a durable, validated reply can clear this reservation.
    if (feedback) run.planningRepairs++;
    run.phase = 'uncertain';
    run.reserved = role;
    save(file, run);
    try {
      const reply = dispatch(cwd, adapter, {
        name, identity, tier, role, changeDir: join(cwd, 'openspec/changes', name),
        previous: feedback ?? run.previous, remaining,
      }, timeout);
      run.usage = account(run.usage, reply);
      if (role === 'Architect') {
        save(file, run);
        feedback = planningFeedback(checkPlan, cwd, name);
        run.previous = feedback === '' ? reply.summary : 'Planning check failed';
        if (feedback && run.planningRepairs < 2) {
          // Keep the durable reservation until the next launch or budget stop.
          delete run.reserved;
          run.phase = 'Architect';
          continue;
        }
        run.phase = feedback === '' ? 'review' : 'planning-blocked';
      } else {
        run.previous = reply.summary;
        run.phase = advance(run, role, reply, limits);
      }
      delete run.reserved;
      save(file, run);
    } catch {
      return result('uncertain', read(file).usage, 'Inspect reserved launch without replay');
    }
    if (run.phase === 'review') break;
  }
  return handoff(run, name, tier);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const output = runAgents(process.argv.slice(2));
    console.log(JSON.stringify(output));
    if (!['review', 'verify'].includes(output.phase)) process.exitCode = 1;
  } catch {
    console.log(JSON.stringify(result('blocked', null, 'Check intake, adapter, limits and checkpoint')));
    process.exitCode = 1;
  }
}
