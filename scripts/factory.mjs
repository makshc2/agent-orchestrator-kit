import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { reviewVerdicts } from '../bin/review-verdict.js';
import { changedFiles, currentHead, kitCommand, selectTests } from '../bin/affected-tests.js';
import { scopeIds } from '../bin/hooks/adapters/shared.js';
import { bindSession } from '../bin/hooks/binding.js';
import { withLease } from '../bin/hooks/workflow/jobs.js';
import { classifyChecks } from '../bin/hooks/workflow/pr-report.js';
import { fingerprint } from '../bin/hooks/workflow/fingerprint.js';
import { readVerifierConfig, runVerification } from '../bin/hooks/workflow/evidence.js';
import { logFailure } from './factory-failure-log.mjs';
import { confirmedFailure, PROOF_MARKER } from '../bin/hooks/workflow/learning-proof.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(path, 'utf8');

export function runKit(cwd, ...args) {
  return kitProcess(cwd, args);
}

function kitProcess(cwd, args, session) {
  const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
  if (session) {
    // Preserve fd 3 bytes for the proof limit and strict UTF-8 decoding.
    options.encoding = 'buffer';
    options.stdio.push('pipe');
    options.env = { ...process.env, [PROOF_MARKER]: createHash('sha256').update(session).digest('hex') };
  }
  return spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), ...args], options);
}

function reviewedPlan(dir, name, run) {
  for (const gate of ['--review', '--review-md']) {
    if (run('gate-check', gate, name).status !== 0) throw Error(`Failed gate-check ${gate}`);
  }
  return readPlan(dir);
}

// Freeze the same local references for planning, implementation and verification.
// Preserve the previous digest for every task without a design brief.
export function designDigest(dir) {
  const brief = join(dir, 'design-brief.md');
  const info = path => lstatSync(path, { throwIfNoEntry: false });
  if (!info(brief)) return null;
  const hash = createHash('sha256');
  let remaining = 72 * 1024 * 1024;
  function add(file) {
    const path = join(dir, file);
    const entry = info(path);
    if (entry?.isDirectory() && file !== 'design-brief.md') {
      for (const child of readdirSync(path).sort()) add(join(file, child));
      return;
    }
    if (!entry?.isFile() || (remaining -= entry.size) < 0) throw Error('Check local design files');
    hash.update(JSON.stringify([file, entry.size])).update(readFileSync(path));
  }
  if (!info(dir)?.isDirectory()) throw Error('Check local design directory');
  add('design-brief.md');
  if (info(join(dir, 'assets'))) add('assets');
  return hash.digest('hex');
}

export const designChanged = Error('Restore the captured design-brief.md and assets/ before continuing. Use a new task for a different design.');

export function checkDesign(dir, design) {
  if (!design) return;
  try {
    if (design.digest && designDigest(dir) === design.digest) return;
  } catch { /* Treat missing, unreadable and linked references alike. */ }
  throw designChanged;
}

function planFiles(dir) {
  const specs = readdirSync(join(dir, 'specs')).sort().map(id => join('specs', id, 'spec.md'));
  return ['proposal.md', 'design.md', 'review.md', 'apply-notes.md', 'tasks.md', ...specs];
}

export function readPlan(dir) {
  const hash = createHash('sha256');
  const design = designDigest(dir);
  if (design) hash.update(design);
  let task;
  for (const file of planFiles(dir)) {
    let text = read(join(dir, file));
    if (file === 'review.md') {
      const lines = reviewVerdicts(text);
      if (lines.length !== 1 || lines[0].verdict !== 'APPROVE') throw Error('APPROVE required');
    }
    if (file === 'tasks.md') {
      task = text.match(/^- \[ \] (\d+\.\d+)[ \t]/m)?.[1];
      text = text.replace(/^- \[[xX]\] (?=\d+\.\d+[ \t])/gm, '- [ ] ');
    }
    hash.update(JSON.stringify([file, text]));
  }
  return { digest: hash.digest('hex'), task };
}

function save(file, state) {
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
}

export function readReport(report) {
  if (report.status !== 0 || report.error || report.signal) return null;
  try { return JSON.parse(report.stdout); } catch { return null; }
}

export function currentReport(cwd, name) {
  const result = runKit(cwd, 'hooks', 'report', '--change', name, '--json');
  return readReport(result);
}

export function taskStatus(cwd, name) {
  const path = join(cwd, 'openspec/changes', name, 'tasks.md');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return 'missing';
  const tasks = [...readFileSync(path, 'utf8').matchAll(/^\s*- \[([ xX])\]/gm)];
  if (!tasks.length) return 'missing';
  return tasks.some(task => task[1] === ' ') ? 'pending' : 'done';
}

export function hasActiveChange(cwd, name) {
  return lstatSync(join(cwd, 'openspec/changes', name), { throwIfNoEntry: false })?.isDirectory() === true;
}

export function quickReady(cwd, name, report = id => currentReport(cwd, id)) {
  if (!hasActiveChange(cwd, name) || taskStatus(cwd, name) !== 'done') return false;
  const checks = report(name)?.checks;
  return Array.isArray(checks) && checks.some(c => c?.scope === 'full')
    && checks.every(c => c?.status === 'PASS');
}

export function currentPlan(dir, digest) {
  try { return readPlan(dir).digest === digest; } catch { return false; }
}

export function matchesEvidence(name, evidence, report) {
  if (report?.change !== name || evidence?.change !== name || evidence.scope !== 'full'
      || typeof evidence.reused !== 'boolean' || typeof evidence.key !== 'string' || !/^[a-f0-9]{16}$/.test(evidence.key)
      || typeof evidence.evidenceId !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.evidenceId)
      || !Array.isArray(report.checks) || !report.checks.every(row => row?.status === 'PASS')) return false;
  const matches = report.checks.filter(row => row.key === evidence.key);
  return matches.length === 1 && matches[0].scope === 'full' && matches[0].evidenceId === evidence.evidenceId;
}

function safeChecks(checks) {
  if (!Array.isArray(checks)) return [];
  return checks.map(check => ({
    status: ['PASS', 'FAIL', 'TIMEOUT', 'SKIPPED', 'STALE'].includes(check?.status) ? check.status : 'UNAVAILABLE',
    scope: ['full', 'narrowed'].includes(check?.scope) ? check.scope : 'unknown',
  }));
}

function validateName(name) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name ?? '') || name === 'archive') throw Error('Invalid change');
}

export async function intermediate([stage, name, ...extra], cwd = root, runner, map) {
  validateName(name);
  if (!['affected', 'module'].includes(stage) || extra.length) throw Error('Expected affected or module and a change');
  const dir = join(cwd, 'openspec/changes', name);
  const { digest, task } = reviewedPlan(dir, name, runner ?? ((...args) => runKit(cwd, ...args)));
  const file = join(cwd, '.agents/factory', name + '.json');
  const prior = existsSync(file) ? JSON.parse(read(file)) : null;
  if (prior?.digest !== digest) throw Error('Matching reviewed start required');
  if (!task) throw Error('No pending task');

  const ids = scopeIds(cwd);
  const session = randomUUID();
  const { binding } = await bindSession({ projectDir: cwd, ids, change: name, role: 'implementer', task, session });
  const { options } = readVerifierConfig(cwd);
  const sameStart = () => isDeepStrictEqual(JSON.parse(read(file)), prior);
  return withLease({ projectDir: cwd, ids, timeoutMs: options?.timeoutMs }, async ({ ownerToken, signal, renew }) => {
    // Another job may have edited the tree while this invocation waited.
    const plan = readPlan(dir);
    if (!sameStart() || plan.digest !== digest || plan.task !== task) throw Error('Plan changed while waiting');

    const verifierBefore = readVerifierConfig(cwd);
    if (!isDeepStrictEqual(options, verifierBefore.options)) throw Error('Verification options changed while waiting');
    const { baseCommand } = verifierBefore;
    const exclusions = planFiles(dir).map(path => 'openspec/changes/' + name + '/' + path);
    function selection() {
      if (baseCommand !== kitCommand || !binding.files.length) return null;
      const changes = changedFiles(cwd, prior.head, exclusions);
      return changes && selectTests(cwd, changes, stage, map);
    }
    const tests = selection();
    const scope = tests ? 'narrowed' : 'full';
    const command = tests ? kitCommand.replace('test/*.test.js', tests.join(' ')) : baseCommand;
    const { ok, record, drift } = await runVerification({
      projectDir: cwd, ids, changeId: name, sessionId: session, taskId: task,
      ownerToken, transient: true,
      ...(tests && { narrowCommand: command, reason: 'Factory ' + stage }),
    });
    if (drift?.length) logFailure(cwd, name, { phase: 'verify', reason: 'CONCURRENT_CHANGE', paths: drift });
    const verifier = readVerifierConfig(cwd);
    let passed = false;
    if (ok && record?.exitCode === 0 && verifier.ok && isDeepStrictEqual(verifier, verifierBefore)
        && record.actualDigest === createHash('sha256').update(command).digest('hex')
        && record.scope?.mode === scope && record.status === scope
        && (!tests || record.scope.reason === 'Factory ' + stage)) {
      const current = await fingerprint(cwd, name, verifier.options);
      const [check] = classifyChecks([{ key: record.key, ok: true, value: record }], {
        ids, changeId: name, digest: current.digest, unstable: current.unstable, baseDigest: verifier.baseDigest, baseCommand,
      });
      const finalPlan = readPlan(dir);
      passed = !signal.aborted && (await renew()).ok && check.status === 'PASS' && finalPlan.digest === digest && finalPlan.task === task
        && sameStart() && isDeepStrictEqual(selection(), tests) && isDeepStrictEqual(readVerifierConfig(cwd), verifier);
    }
    return { stage, scope, passed };
  });
}

export function factory([action, name, ...options], cwd = root, runner, onFailure) {
  const run = runner ?? ((...args) => runKit(cwd, ...args));
  validateName(name);
  if (!['start', 'verify'].includes(action)) throw Error('Expected start or verify');
  let interventions = null;
  if (options.length) {
    if (action !== 'verify' || options.length !== 2 || options[0] !== '--interventions'
        || !/^\d+$/.test(options[1]) || !Number.isSafeInteger(Number(options[1]))) {
      throw Error('Expected --interventions N');
    }
    interventions = Number(options[1]);
  }
  const dir = join(cwd, 'openspec/changes', name);
  const { digest, task } = reviewedPlan(dir, name, run);
  const store = join(cwd, '.agents/factory');
  const file = join(store, name + '.json');
  const prior = existsSync(file) ? JSON.parse(read(file)) : null;
  if (action === 'verify') {
    if (prior?.digest !== digest) throw Error('Matching reviewed start required');
    if (!task) throw Error('No pending task');
    const session = randomUUID();
    const binding = ['--change', name, '--session', session];
    const bind = run('hooks', 'bind', ...binding, '--role', 'implementer', '--task', task);
    if (bind.status !== 0) throw Error('Session binding failed');
    const verify = ['hooks', 'verify', ...binding, '--json'];
    const verification = onFailure && !runner ? kitProcess(cwd, verify, session) : run(...verify);
    const report = readReport(run('hooks', 'report', '--change', name, '--json'));
    const checks = safeChecks(report?.checks);
    // The hooks can see a newer plan than the one approved at start.
    const planDrift = !currentPlan(dir, digest);
    const receipt = readReport(verification);
    const passed = !planDrift && matchesEvidence(name, receipt, report);
    const { key, evidenceId, scope, reused } = receipt ?? {};
    const state = {
      digest, head: prior.head, startedAt: prior.startedAt, elapsedMs: Date.now() - prior.startedAt,
      attempts: prior.attempts + 1, retries: prior.attempts, interventions, checks, planDrift, passed,
      ...(passed && { evidence: { change: name, key, evidenceId, scope, reused } }),
    };
    save(file, state);
    if (onFailure && !passed && !planDrift && verification.output?.[3]) {
      try {
        const proof = confirmedFailure(cwd, name, session, verification, report, readVerifierConfig(cwd));
        if (proof) onFailure(proof);
      } catch { /* No private evidence on an unreadable or inconsistent snapshot. */ }
    }
    return state;
  }
  if (prior?.digest === digest) return prior;
  if (!task) throw Error('No pending task');
  mkdirSync(store, { recursive: true });
  const state = { digest, head: currentHead(cwd), startedAt: Date.now(), attempts: 0 };
  save(file, state);
  return state;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const local = ['affected', 'module'].includes(args[0]);
  try {
    if (args.length === 1 && args[0] === '--help') {
      console.log(`Standard in the kit checkout, after reviewed start:
  node scripts/factory.mjs affected <name>    during development
  node scripts/factory.mjs module <name>      after implementation and each repair
The Factory map covers scripts/factory*.mjs and related tests. All uncommitted
changes count, including edits before start. Unknown impact runs the full command.
Intermediate results are temporary. Leave the last task unchecked.
The parent chat must run final verification outside role calls:
  node bin/agent-orchestrator.js factory verify <name>
Completion requires a current full PASS and all checks passing.`);
    } else {
      const result = local ? await intermediate(args) : factory(args);
      console.log(JSON.stringify(result));
      if ((local || args[0] === 'verify') && !result.passed) process.exitCode = 1;
    }
  } catch (error) {
    const { storedLanguage } = await import('./factory-language.mjs');
    const { cliMessages } = await import('./factory-cli-messages.mjs');
    const messages = cliMessages[storedLanguage(root, args[1]) ?? 'en'];
    console.error(local ? messages.verify : messages === cliMessages.en ? error.message : messages.failure);
    process.exitCode = 1;
  }
}
