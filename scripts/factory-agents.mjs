import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  advisoryBudget, allowance, analysisConsent, analysisReport, analysisShare, checkBudget, checkedAgents, effectiveLimits,
  normalizeLimits, raisedTokenLimits, validateAnalysis, validateCharges,
} from './factory-task-budget.mjs';
import { analyze, coordinator } from './factory-analysis.mjs';
import { workflowLanguage } from './factory-language.mjs';
import { adapterEnvironment } from './factory-agent-messages.mjs';
import { workflow } from './factory-workflow.mjs';
import { checkDesign, designChanged } from './factory.mjs';
import { executorLabel, openJournal } from './factory-live.mjs';
import { dispatchProvider, installedProviders, loadProviders, supportsAnalysis } from './factory-providers.mjs';
import { allocation, codexEstimate, launchReport, spending } from './factory-usd.mjs';
import { collectReviewFindings, withLearning, printLearning } from '../bin/factory-learning.js';
import { codexCostMicros, codexPricingFor } from '../bin/openai-cost-estimate.js';
import {
  codexArgs, phaseCharge, phasePlanFor, phaseRow, PhaseUnavailable, validatePhaseCalls, validatePhasePlan,
} from './factory-phase-models.mjs';
import { SCRIPT_PREFIX, markRunning, operatorFor, readHold, validName } from './factory-status.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const count = value => Number.isSafeInteger(value) && value >= 0;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const meters = ['tokens', 'costMicros'];

function note(action) {
  try {
    return action();
  } catch {
    return;
  }
}

const roles = ['Architect', 'Implementer', 'Reviewer'];

function fields(value, allowed) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length > 0 && Object.keys(value).every(k => allowed.includes(k));
}

function validateBreakdown(run, limits) {
  const data = run.byRole;
  if (!fields(data, roles)) throw Error('Invalid checkpoint');
  let total = { tokens: 0, costMicros: 0 };
  for (const role of roles) {
    const row = data[role];
    if (!fields(row, ['attempts', ...meters]) || !count(row.attempts)
        || meters.some(k => row.attempts === 0 ? row[k] !== 0 : row[k] !== null && !count(row[k]))) {
      throw Error('Invalid checkpoint');
    }
    total = account(total, row);
  }
  const i = data.Implementer.attempts;
  const r = data.Reviewer.attempts;
  // A reserve can leave no allowance even for the first planning call.
  const beforeLaunch = run.phase === 'budget' && !i && run.planningRepairs === 0
    && (run.analysis ? !data.Architect.attempts && !analysisShare(allowance(limits, run, 'Architect'), limits)
      : meters.some(k => limits[k] !== undefined && limits.reviewerReserve?.[k] === limits[k]));
  const initial = run.analysis && data.Architect.attempts > 1 ? 2 : 1;
  if (meters.some(k => total[k] !== run.usage[k])
      || data.Architect.attempts !== (beforeLaunch ? 0 : run.planningRepairs + initial)
      || r > i || i - r > 1 || i < run.repairs || i - run.repairs > 1
      || (['review', 'planning', 'planning-blocked'].includes(run.phase) && i !== 0)
      || (run.phase === 'verify' && (!r || r !== i))) throw Error('Invalid checkpoint');
}

function loadRun(run, { binding, limits, snapshot, budget, codexPricing, phasePlan, intake }) {
  const phases = ['uncertain', 'planning', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
  if (!phases.includes(run?.phase) || !count(run.repairs) || run.repairs > limits.repairs
      || (run.planningRepairs !== undefined && (!count(run.planningRepairs) || run.planningRepairs > 2))
      || !run.usage || Object.keys(run.usage).length !== 2
      || meters.some(key => run.usage[key] !== null && !count(run.usage[key]))) {
    throw Error('Invalid checkpoint');
  }
  validateAnalysis(run, intake);
  if (run.byRole !== undefined) validateBreakdown(run, limits);
  else if (limits.roles || limits.reviewerReserve) throw Error('Invalid legacy checkpoint');
  if (run.binding !== binding || !isDeepStrictEqual(run.phasePlan, phasePlan) || !isDeepStrictEqual(run.codexPricing, codexPricing)) throw Error('Binding changed');
  if (run.budgetResume !== undefined && (!snapshot || run.phase !== 'budget'
      || !['review', 'Implementer', 'Reviewer', 'verify'].includes(run.budgetResume))) throw Error('Invalid budget stop');
  if (['Implementer', 'Reviewer', 'verify'].includes(run.budgetResume)
      && (!text(run.plan?.digest, 128) || !count(run.plan.startedAt) || !text(run.implementer, 128))) {
    throw Error('Invalid budget stop plan');
  }
  if (snapshot) {
    validateCharges(run, snapshot);
    if (!isDeepStrictEqual(run.taskBudget.originalLimits, budget.originalLimits)) throw Error('Binding changed');
  } else if (run.taskBudget !== undefined || run.timeMs !== undefined) {
    throw Error('Invalid checkpoint');
  }
  if (!snapshot && (Object.hasOwn(run, 'phasePlan') || Object.hasOwn(run, 'phaseCalls'))) validatePhaseCalls(run, intake);
  if (run.phase === 'uncertain') {
    if (!['Architect', 'Implementer', 'Reviewer'].includes(run.reserved)) throw Error('Invalid checkpoint');
    return run;
  }
  if (run.reserved !== undefined || !text(run.previous, 4096)) throw Error('Invalid checkpoint');
  // A held plan repair can continue only while a planning repair is left.
  if (run.phase === 'planning' && !(run.planningRepairs < 2)) throw Error('Invalid planning checkpoint');
  if (['review', 'planning', 'planning-blocked'].includes(run.phase)) {
    if (run.plan || run.repairs || run.implementer) throw Error('Invalid planning checkpoint');
  } else if (run.phase !== 'budget' && (!text(run.plan?.digest, 128)
      || !count(run.plan.startedAt) || !text(run.implementer, 128))) {
    throw Error('Invalid code checkpoint');
  }
  return run;
}

function dispatch(cwd, adapter, { language, ...request }, timeout) {
  const child = spawnSync(process.execPath, [adapter], {
    cwd, env: adapterEnvironment(process.env, language), input: JSON.stringify(request), encoding: 'utf8', timeout,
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

function result(phase, run, next) {
  const limits = run?.taskBudget?.effectiveLimits;
  const unreported = phase === 'uncertain' && limits?.initialCostMicros
    && run.taskBudget.charges.length < roles.reduce((sum, role) => sum + run.byRole[role].attempts, 0);
  const estimate = codexEstimate(run);
  const usd = limits?.initialCostMicros && spending(limits, unreported ? null : run.usage.costMicros, estimate);
  return { phase, usage: run?.usage ?? null, byRole: run?.byRole ?? null, next,
    ...(run?.analysis && { analysis: analysisReport(run) }),
    ...(usd && { usd }), ...(estimate && { codexEstimate: estimate }) };
}

function account(usage, reply, overflow) {
  const totals = {};
  for (const key of meters) {
    const sum = usage[key] === null || reply[key] === null ? null : usage[key] + reply[key];
    if (sum !== null && !count(sum)) overflow?.add(key);
    totals[key] = count(sum) ? sum : null;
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
function planningFeedback(checkPlan, cwd, name, journal) {
  note(() => journal?.checkOpen());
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
  } finally {
    note(() => journal?.checkClosed());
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

function handoff(run, name, tier, prefix = SCRIPT_PREFIX) {
  const next = {
    review: '/opsx:review ' + name,
    verify: prefix + 'verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
    uncertain: 'Inspect reserved launch without replay',
    'planning-blocked': 'Inspect local Tier 1 validation and planning attempts',
    blocked: 'Inspect reviewer identity or exhausted repair allowance',
    budget: 'Inspect usage limits before further work',
  };
  const stoppedBatch = run.analysis && run.byRole.Architect.attempts === 1 && run.phase === 'planning-blocked';
  return result(run.phase, run, stoppedBatch ? 'Inspect incomplete analysis. A new launch requires fresh consent.' : next[run.phase]);
}

function recordCall(run, role, reply, slot = null) {
  const { calls, executors } = run.taskBudget;
  if (!calls) return;
  const executor = executors[role];
  const cli = ['claude', 'cursor', 'grok-cursor'].includes(executor);
  const fingerprint = cli ? reply?.fingerprint : reply?.agent && hash(reply.agent.trim());
  const kind = !reply ? 'unknown' : fingerprint ? 'linked' : 'unlinked';
  let { freshInput = null, output = null, cacheRead = null, cacheWrite = null } = cli && reply || {};
  if (executor === 'codex' && reply && count(reply.outputTokens) && count(reply.inputTokens)
      && reply.inputTokens + reply.outputTokens === reply.tokens) {
    output = reply.outputTokens;
    if (count(reply.cacheReadTokens) && reply.cacheReadTokens <= reply.inputTokens) {
      cacheRead = reply.cacheReadTokens;
      freshInput = reply.inputTokens - cacheRead;
    }
  }
  const costMicros = reply?.costMicros ?? null;
  const estimated = run.phasePlan?.roles.includes(role) || run.codexPricing?.roles.includes(role) || (cli && reply?.costSource === 'estimated');
  calls.push({ role, attempt: run.byRole[role].attempts, slot, executor, kind, fingerprint: fingerprint ?? null,
    freshInput, output, cacheRead, cacheWrite, tokens: reply?.tokens ?? null, costMicros,
    costSource: costMicros === null ? null : estimated ? 'estimated' : 'reported' });
}

function collectAnalysis(replies, share, pricing, journal, events) {
  const sessions = new Set();
  const proposals = [];
  const overflow = new Set();
  let usage = { tokens: 0, costMicros: 0 };
  const items = replies.map((reply, index) => {
    if (reply) {
      if (pricing) reply.costMicros = codexCostMicros(reply, pricing);
      note(() => journal?.callClosed({
        total: reply.tokens, in: reply.inputTokens, out: reply.outputTokens, cached: reply.cacheReadTokens,
      }, events[index]));
    } else note(() => journal?.callUnknown(events[index]));
    const tokens = reply?.tokens ?? null;
    const costMicros = reply?.costMicros ?? null;
    const item = { slot: index + 1, tokens, costMicros, outcome: 'unknown' };
    usage = account(usage, item, overflow);
    if (reply) {
      const id = reply.fingerprint ?? (text(reply.agent, 128) && hash(reply.agent.trim()));
      if (!id || sessions.has(id) || reply.usageOnly || !text(reply.summary, 4096)) {
        item.outcome = 'invalid';
      } else {
        sessions.add(id);
        proposals.push(reply.summary);
        item.outcome = 'ok';
      }
      if (meters.some(k => share[k] !== undefined && (item[k] === null || item[k] > share[k]))) item.outcome = 'budget';
    }
    return item;
  });
  const over = overflow.size || items.some(item => item.outcome === 'budget'
    || meters.some(k => share[k] !== undefined && usage[k] === null));
  return { items, usage, over, sessions, proposals };
}

function conduct(argv, {
  cwd = root, timeout = 300000, start = workflow, checkPlan = checkTier1, commandPrefix = SCRIPT_PREFIX, journal = null,
  providers = false, raiseTokens, confirmedPlan, confirmedAnalysis, now = () => performance.now(), learning,
} = {}) {
  const [command, name, adapter, config] = argv;
  if (argv.length !== 4 || command !== 'run' || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)
      || name.length > 100 || name === 'archive' || !isAbsolute(adapter) || (!providers && !adapter.endsWith('.mjs'))) {
    throw Error('Invalid arguments');
  }
  const dir = join(cwd, '.agents/factory');
  const intakeFile = join(dir, 'workflows', name + '.json');
  const file = join(dir, 'agents', name + '.json');
  const checkpoint = () => existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  let previous = checkpoint();
  const saved = previous === undefined ? undefined : JSON.parse(previous);
  // A direct run selects once before its first reservation. An existing
  // checkpoint without a schedule always retains the old binding format.
  let phasePlan = saved ? saved.phasePlan : confirmedPlan;
  // Bind the report format so stripping a new breakdown cannot imitate a legacy run.
  const legacy = saved !== undefined && saved?.byRole === undefined;
  function inspect() {
    const workflowDir = join(dir, 'workflows');
    if (![join(cwd, '.agents'), dir, workflowDir].every(path => lstatSync(path).isDirectory())
        || !lstatSync(intakeFile).isFile()) throw Error('Invalid intake');
    const intake = read(intakeFile);
    const language = workflowLanguage(intake, cwd);
    const prompts = join(dir, 'prompts');
    const folder = join(prompts, name);
    for (const path of [prompts, folder]) {
      if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === false) throw Error('Invalid prompt directory');
    }
    const ticket = join(folder, 'ticket.json');
    const info = lstatSync(ticket, { throwIfNoEntry: false });
    if (info && (!info.isFile() || read(ticket).language !== intake.triage?.language)) throw Error('Task language changed');
    const { identity, tier } = intake;
    if (!['Standard', 'Strict'].includes(tier) || !text(identity, 65536)) throw Error('Invalid intake');
    const snapshot = checkBudget(intake);
    const originalLimits = normalizeLimits(read(config));
    if (intake.prompt && !providers) throw Error('Prompt limits changed');
    const decision = analysisConsent(intake, originalLimits);
    const map = providers ? loadProviders(adapter) : null;
    const source = map ? ['providers-v1', map.binding] : [adapter, hash(readFileSync(adapter))];
    let budget;
    if (snapshot) {
      const executors = Object.fromEntries(roles.map(role => [role, map ? map.routes[role].provider : executorLabel(adapter)]));
      if (!isDeepStrictEqual(executors, snapshot.inputs.config.profile.executors)) throw Error('Executor mismatch');
      budget = { snapshotHash: snapshot.hash, executors, originalLimits, effectiveLimits: effectiveLimits(originalLimits, snapshot) };
    }
    const parts = [name, identity, tier, ...source, budget ?? originalLimits];
    if (intake.triage?.language !== undefined) parts.push('language-v1', language);
    if (intake.design) {
      checkDesign(join(cwd, 'openspec/changes', name), intake.design);
      parts.push('design-v1', intake.design.digest);
    }
    if (!saved && !isDeepStrictEqual(decision, confirmedAnalysis)) throw Error('Analysis approval changed');
    if (decision) {
      if (!supportsAnalysis(map.routes.Architect)) throw Error('Read-only analysis unavailable');
      const binary = installedProviders()[map.routes.Architect.provider];
      if (!binary) throw Error('Analysis provider missing');
      parts.push('analysis-v1', decision.offerDigest, hash(readFileSync(coordinator)), binary);
    }
    const builtIn = roles.filter(role => map ? map.routes[role].provider === 'codex'
      : adapter === join(root, 'scripts/factory-codex-adapter.mjs'));
    const limits = budget?.effectiveLimits ?? originalLimits;
    if (builtIn.length && !saved && !phasePlan && !intake.prompt) {
      phasePlan = phasePlanFor({ tier, assessment: intake.triage, repairs: limits.repairs,
        tokens: snapshot?.calculation.limits.tokens ?? limits.tokens ?? null,
        executors: Object.fromEntries(builtIn.map(role => [role, 'codex'])) });
    }
    let codexPricing;
    if (intake.prompt && !isDeepStrictEqual(intake.prompt.phasePlan, phasePlan)) throw Error('Phase approval changed');
    if (phasePlan) {
      validatePhasePlan(phasePlan, intake);
      if (!isDeepStrictEqual(builtIn, phasePlan.roles) || phasePlan.repairs !== limits.repairs
          || phasePlan.enhanced !== Boolean(decision)) throw Error('Phase coverage changed');
      parts.push('codex-phases-v1', phasePlan.digest, Boolean(intake.prompt), intake.prompt?.analysisDecision ?? null);
    } else if (builtIn.length) {
      if (!saved) throw Error('Missing phase plan');
      const priced = builtIn.filter(role => originalLimits.costMicros || originalLimits.roles?.[role]?.costMicros);
      if (priced.length) {
        const pricing = codexPricingFor(saved.codexPricing);
        if (!pricing) throw Error('Missing legacy price');
        codexPricing = { ...pricing, roles: priced };
        parts.push(codexPricing);
      }
    }
    if (!legacy) parts.push('byRole');
    return {
      language, intake, snapshot, map, budget, codexPricing, phasePlan, decision,
      limits, binding: hash(JSON.stringify(parts)),
    };
  }
  const context = inspect();
  const { intake: { identity, tier, phase }, snapshot, map, budget, binding } = context;
  const timeLimit = advisoryBudget(snapshot) ? Infinity : snapshot?.calculation.limits.timeMs;
  const state = saved === undefined ? null : loadRun(saved, context);
  if (state && (state.providers === true) !== providers) throw Error('Provider mode changed');
  if (!state && phase !== 'proposal') throw Error('Expected proposal intake');
  const limits = state?.taskBudget?.effectiveLimits ?? context.limits;
  const run = state ?? {
    ...(context.decision && { analysis: { offerDigest: context.decision.offerDigest, slots: [1, 2, 3] } }),
    ...(context.codexPricing && { codexPricing: context.codexPricing }),
    ...(phasePlan && { phasePlan, phaseCalls: [] }),
    ...(providers && { providers: true }),
    ...(budget && { taskBudget: { ...budget, charges: [], ...(snapshot.version === 3 && { calls: [] }) }, timeMs: 0 }),
    byRole: Object.fromEntries(roles.map(role => [role, { attempts: 0, tokens: 0, costMicros: 0 }])),
    binding, phase: 'Architect', usage: { tokens: 0, costMicros: 0 }, previous: null, repairs: 0, planningRepairs: 0,
  };
  mkdirSync(join(dir, 'agents'), { recursive: true, mode: 0o700 });

  function save() {
    // A gate or adapter may have changed the checkpoint since we validated it.
    if ((budget || phasePlan) && checkpoint() !== previous) throw Error('Checkpoint changed');
    if (snapshot?.version === 3) validateCharges(run, snapshot);
    else if (phasePlan) validatePhaseCalls(run);
    const temp = file + '.' + randomUUID();
    const body = JSON.stringify(run) + '\n';
    writeFileSync(temp, body, { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
    previous = body;
  }

  function approvedStart() {
    const gate = start(['start', name], { cwd });
    const plan = read(intakeFile).run;
    if (gate.failed || gate.phase !== 'apply' || !plan?.digest || !count(plan.startedAt)) throw Error('Check reviewed workflow start');
    if (run.plan && (run.plan.digest !== plan.digest || run.plan.startedAt !== plan.startedAt)) throw Error('Inspect changed plan');
    return { digest: plan.digest, startedAt: plan.startedAt };
  }

  if (raiseTokens !== undefined) {
    const legacyPlan = !run.analysis && phase === 'proposal' && run.byRole?.Architect.attempts > 0 && !run.byRole.Implementer.attempts;
    const next = run.budgetResume ?? (legacyPlan ? 'review' : null);
    if (!snapshot || run.phase !== 'budget' || !next || readHold(cwd, name)) {
      throw Error('Token increase requires a recoverable budget stop');
    }
    const raised = raisedTokenLimits(budget.originalLimits, snapshot, raiseTokens, limits);
    const { raisedTokens, tokenRaises, ...accounting } = run.taskBudget;
    const increases = tokenRaises ?? (raisedTokens === undefined ? [] : [{ after: run.planningRepairs + 1, tokens: raisedTokens }]);
    run.taskBudget = { ...accounting, tokenRaises: [...increases, { after: accounting.charges.length, tokens: raiseTokens }], effectiveLimits: raised };
    run.phase = next;
    delete run.budgetResume;
    run.previous = next === 'review' ? 'Plan recovered after an explicit token increase' : run.previous;
    validateCharges(run, snapshot);
    const needed = next === 'review' ? ['Implementer', 'Reviewer'] : next === 'verify' ? [] : [next];
    if (needed.some(role => !allowance(raised, run, role)) || (needed.length && !(run.timeMs < timeLimit))) {
      throw Error('Invalid taskBudget');
    }
    if ((next === 'review' && planningFeedback(checkPlan, cwd, name, null) !== '') || inspect().binding !== binding) {
      throw Error('Token increase requires a valid plan and unchanged inputs');
    }
    if (next !== 'review') approvedStart();
    note(() => journal?.start(raised, providers ? 'adapter' : executorLabel(adapter)));
    save();
    return handoff(run, name, tier, commandPrefix);
  }

  note(() => journal?.start(limits, providers ? 'adapter' : executorLabel(adapter)));
  let synthesis;
  if (run.analysis && !state) {
    const route = map.routes.Architect;
    const share = analysisShare(allowance(limits, run, 'Architect'), limits);
    if (!share) {
      run.phase = 'budget';
      run.previous = 'Insufficient analysis allowance';
      save();
      return handoff(run, name, tier, commandPrefix);
    }
    if (readHold(cwd, name)) return result('held', run, 'Analysis was not launched');
    if (inspect().binding !== binding) throw Error('Binding changed');
    const rows = run.analysis.slots.map(slot => phaseRow(phasePlan, 'Architect', 1, slot));
    run.phase = 'uncertain';
    run.reserved = 'Architect';
    run.byRole.Architect.attempts++;
    save();
    const events = run.analysis.slots.map(() => note(() => journal?.callOpen('Architect', 'uncertain', route.provider)));
    const pricing = route.provider === 'codex' && context.codexPricing;
    const requests = rows.map(row => ({
      kind: 'analysis', language: context.language, name, identity, tier, changeDir: join(cwd, 'openspec/changes', name), remaining: share,
      ...codexArgs(row), ...(pricing && { codexModel: pricing.model }),
    }));
    const started = now();
    const replies = analyze(route, requests, { cwd, timeout });
    rows.forEach((row, index) => {
      if (!row) return;
      const charge = phaseCharge(row, replies[index]);
      run.phaseCalls.push(charge);
      if (replies[index]) replies[index].costMicros = charge.costMicros;
    });
    const elapsed = now() - started;
    if (elapsed < 0 || !count(Math.ceil(elapsed))) throw Error('Invalid dispatch time');
    const { items, usage, over, sessions, proposals } = collectAnalysis(replies, share, pricing, journal, events);
    replies.forEach((reply, i) => recordCall(run, 'Architect', reply, i + 1));
    run.timeMs = Math.ceil(elapsed);
    run.taskBudget.charges.push({ role: 'Architect', ...usage, timeMs: run.timeMs, items });
    run.usage = usage;
    Object.assign(run.byRole.Architect, usage);
    // Keep the reservation durable until the next one replaces it. Proposals
    // only exist in this invocation, so a crash here cannot resume synthesis.
    save();
    const exhausted = over || run.timeMs >= timeLimit || !allowance(limits, run, 'Architect');
    if (exhausted || proposals.length !== 3 || readHold(cwd, name)) {
      run.phase = exhausted ? 'budget' : 'planning-blocked';
      run.previous = 'Analysis stopped before synthesis';
      delete run.reserved;
      save();
      return handoff(run, name, tier, commandPrefix);
    }
    synthesis = { proposals, sessions };
    run.phase = 'Architect';
  }
  let feedback;
  while (['Architect', 'planning', 'review', 'Implementer', 'Reviewer'].includes(run.phase)) {
    if (readHold(cwd, name)) {
      // A pending plan repair becomes a checkpoint that can continue, not an uncertain reservation.
      if (synthesis) {
        run.phase = 'planning-blocked';
        run.previous = 'Analysis interrupted before synthesis';
        delete run.reserved;
        save();
      } else if (feedback) {
        run.phase = 'planning';
        save();
      }
      return result('held', run, 'Lift the operator hold with ' + commandPrefix + 'resume ' + name);
    }
    if (run.phase === 'planning') {
      // Findings are never stored, so the local check runs again before the next repair.
      feedback = planningFeedback(checkPlan, cwd, name, journal);
      if (!feedback) {
        run.previous = feedback === '' ? 'Planning check passed after an operator hold' : 'Planning check failed';
        run.phase = feedback === '' ? 'review' : 'planning-blocked';
        save();
        break;
      }
      run.phase = 'Architect';
    }
    const role = run.phase === 'review' ? 'Implementer' : run.phase;
    const remaining = allowance(limits, run, role);
    if (!remaining || (budget && (run.timeMs === null || run.timeMs >= timeLimit))) {
      if (budget && role !== 'Architect' && count(limits.tokens) && count(run.usage.tokens)
          && count(run.timeMs) && run.timeMs < timeLimit) run.budgetResume = run.phase;
      run.phase = 'budget';
      run.previous ??= 'Budget stop';
      save();
      break;
    }
    if (role !== 'Architect') {
      try {
        run.plan = approvedStart();
      } catch {
        learning.invalidStart = true;
        return result('blocked', run, 'Check reviewed workflow start');
      }
    }
    try {
      if (inspect().binding !== binding) throw Error('Binding changed');
    } catch (error) {
      if (!synthesis) throw error;
      run.phase = 'planning-blocked';
      run.previous = 'Analysis binding changed before synthesis';
      delete run.reserved;
      save();
      return handoff(run, name, tier, commandPrefix);
    }
    const selected = phaseRow(phasePlan, role, run.byRole?.[role]?.attempts + 1);
    // Only a durable, validated reply can clear this reservation.
    if (feedback) run.planningRepairs++;
    run.phase = 'uncertain';
    run.reserved = role;
    const row = run.byRole?.[role];
    if (row && !count(++row.attempts)) throw Error('Attempt overflow');
    save();
    const route = map?.routes[role];
    note(() => journal?.callOpen(role, run.phase, route?.provider));
    let recorded = false;
    try {
      const request = {
        language: context.language, name, identity, tier, role, changeDir: join(cwd, 'openspec/changes', name),
        previous: feedback ?? run.previous, remaining,
        ...(synthesis && { proposals: synthesis.proposals }),
        ...codexArgs(selected),
        ...(context.codexPricing?.roles.includes(role) && { codexModel: context.codexPricing.model }),
      };
      // The provider sees the current allocation. Only the confirmed ceiling is a hard stop.
      if (limits.initialCostMicros) {
        const spent = run.usage.costMicros;
        request.remaining = { ...remaining, costMicros: Math.min(remaining.costMicros, allocation(limits, spent) - spent) };
      }
      const started = budget && now();
      const reviewEvidence = {};
      const reply = providers ? dispatchProvider(route, request, { cwd, timeout, reviewEvidence }) : dispatch(cwd, adapter, request, timeout);
      if (selected) {
        const charge = phaseCharge(selected, reply);
        run.phaseCalls.push(charge);
        reply.costMicros = charge.costMicros;
      } else if (request.codexModel && reply.costMicros === null) {
        reply.costMicros = codexCostMicros(reply, context.codexPricing);
      }
      if (budget) recordCall(run, role, reply);
      if (providers && !reply.usageOnly) reply.agent = reply.fingerprint ?? hash(reply.agent.trim());
      const reused = synthesis && synthesis.sessions.has(reply.agent);
      if (synthesis) reply.summary = 'Consolidated planning completed';
      if (budget) {
        const elapsed = now() - started;
        const timeMs = Math.ceil(elapsed);
        if (elapsed < 0 || !count(timeMs)) throw Error('Invalid dispatch time');
        const total = run.timeMs + timeMs;
        run.timeMs = count(total) ? total : null;
        run.taskBudget.charges.push({ role, tokens: reply.tokens, costMicros: reply.costMicros, timeMs,
          ...(synthesis && { outcome: reused ? 'invalid' : 'ok' }) });
      }
      synthesis = undefined;
      const overflow = new Set();
      run.usage = account(run.usage, reply, overflow);
      if (row) Object.assign(row, account(row, reply, overflow));
      save();
      note(() => journal?.callClosed({
        total: reply.tokens, in: reply.inputTokens ?? null, out: reply.outputTokens ?? null, cached: reply.cacheReadTokens,
      }));
      recorded = true;
      if (role === 'Architect') feedback = reused ? null : planningFeedback(checkPlan, cwd, name, journal);
      const changesRequested = role === 'Reviewer' && reply.verdict === 'REQUEST CHANGES';
      const tokenStop = remaining.tokens !== undefined && (reply.tokens === null || reply.tokens > remaining.tokens);
      const timeOrCostStop = (budget && (run.timeMs === null || run.timeMs > timeLimit))
          || (limits.initialCostMicros && role === 'Architect' && run.usage.costMicros === limits.costMicros)
          || (remaining.costMicros !== undefined && (reply.costMicros === null || reply.costMicros > remaining.costMicros));
      const otherStop = timeOrCostStop || (budget && changesRequested && !remaining.repairs);
      if (tokenStop || otherStop) {
        const usable = !reply.usageOnly && !overflow.size && (role !== 'Reviewer' || ['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict));
        const resume = budget && usable && tokenStop && !otherStop && count(run.usage.tokens)
          ? role === 'Architect' ? (feedback === '' ? 'review' : null) : advance(run, role, reply, limits) : null;
        if (resume && resume !== 'blocked') run.budgetResume = resume;
        run.phase = 'budget';
        run.previous = run.budgetResume ? reply.summary : 'Budget stop';
      } else if (providers && reply.usageOnly) {
        throw Error('Invalid reviewer response');
      } else if (overflow.size) {
        return handoff(run, name, tier, commandPrefix);
      } else if (providers && role === 'Reviewer' && !['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict)) {
        throw Error('Invalid reviewer verdict');
      } else if (role === 'Architect') {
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
      save();
      // A final independent finding still counts when only the repair allowance ran out.
      if (changesRequested && !reply.usageOnly && !reviewEvidence.usageOnly && !overflow.size && !tokenStop && !timeOrCostStop
          && text(reply.summary, 4096) && text(reply.agent, 128) && text(run.implementer, 128)
          && reply.agent.trim() !== run.implementer.trim()) {
        if (!note(() => collectReviewFindings(cwd, name, reply.summary))) learning.recordingFailed = true;
      }
    } catch (error) {
      if (!recorded) note(() => journal?.callUnknown());
      const saved = loadRun(read(file), context);
      if (providers && saved.phase === 'uncertain') {
        const reason = error.code === 'PROVIDER_LAUNCH' ? 'launch failed' : 'response could not be accepted';
        return result('uncertain', saved, role + ' provider ' + reason + '. Inspect the role and OpenSpec files manually without replay.');
      }
      return handoff(saved, name, tier, commandPrefix);
    }
    if (run.phase === 'review') break;
  }
  return handoff(run, name, tier, commandPrefix);
}

export function runAgents(argv, options = {}) {
  const cwd = options.cwd ?? root;
  const prefix = options.commandPrefix ?? SCRIPT_PREFIX;
  const name = argv[1];
  const intakeFile = validName(name) && join(cwd, '.agents/factory/workflows', name + '.json');
  const known = intakeFile && existsSync(intakeFile);
  const invalid = 'Check provider map, adapter, intake, limits and checkpoint before continuing';
  if (known) {
    try {
      const intake = read(intakeFile);
      checkBudget(intake);
      checkedAgents(cwd, name, intake);
    } catch (error) {
      if (!options.providers) throw error;
      return blockedRun(cwd, name, prefix, invalid);
    }
  }
  let end = () => {};
  try {
    if (known) end = markRunning(cwd, name, 'run', prefix);
  } catch (error) {
    // Only the call-record refusal is shown: it carries no private text and names the way out.
    if (error.refusal !== true) throw error;
    return blockedRun(cwd, name, prefix, error.message);
  }
  const journal = openJournal(cwd, name, end.id ?? randomUUID());
  const learning = { invalidStart: false, recordingFailed: false };
  let output;
  try {
    output = conduct(argv, { ...options, journal, learning });
  } catch (error) {
    learning.invalidStart = true;
    if (error instanceof PhaseUnavailable || error === designChanged) output = result('blocked', null, error.message);
    else if (options.providers) output = result('blocked', null, invalid);
    else throw error;
  } finally {
    if (output) note(() => journal.finish(output.phase));
    end();
  }
  const agentsNext = output.phase === 'blocked' ? output.next : undefined;
  const response = { ...output, operator: operatorFor(cwd, name, { prefix, agentsNext, providers: options.providers }) };
  return known && !learning.invalidStart ? withLearning(cwd, response, learning.recordingFailed) : response;
}

// A refused run still tells the operator what is running and what to do.
export function blockedRun(cwd, name, prefix = SCRIPT_PREFIX, why = 'Check intake, adapter, limits and checkpoint') {
  return { ...result('blocked', null, why), operator: operatorFor(cwd, name, { prefix }) };
}

// A run that threw: the line repeats the fixed reason, never the private diagnostic.
export function refusedRun(cwd, name, prefix = SCRIPT_PREFIX) {
  const output = blockedRun(cwd, name, prefix);
  return { ...output, operator: operatorFor(cwd, name, { prefix, refused: output.next }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let output;
  try {
    output = runAgents(process.argv.slice(2));
  } catch {
    output = refusedRun(root, process.argv[3]);
  }
  console.log(JSON.stringify(launchReport(output, root, process.argv[3])));
  printLearning(output);
  console.error(output.operator.line);
  if (!['review', 'verify'].includes(output.phase)) process.exitCode = 1;
}
