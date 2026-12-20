import { detectLanguage, validateLanguage, workflowLanguage } from './factory-language.mjs';
import { checkProgress, closeVerification, currentApproval } from './factory-cycle.mjs';
import { validateQuickCall } from './factory-phase-models.mjs';
import { checkDesign, currentPlan, designDigest, factory, matchesEvidence, readPlan, readReport, runKit } from './factory.mjs';
import { collectCheckFailures, withLearning, printLearning } from '../bin/factory-learning.js';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { analysisConsent, createBudget, checkBudget, checkedAgents, normalizeLimits } from './factory-task-budget.mjs';
import { triage, tiers } from './factory-triage.mjs';
import {
  SCRIPT_PREFIX, callInfo, clearHold, closeStale, factoryStatus, guardLive, markRunning, operatorFor, readHold,
} from './factory-status.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const positive = value => Number.isSafeInteger(value) && value > 0;
const nextAttempt = count => Number.isSafeInteger(count) && count >= 0 ? count + 1 : null;
const load = path => JSON.parse(readFileSync(path, 'utf8'));

function assess(input, prior, cwd, name) {
  const { description, ticket, files, quick, local, knownCheck, highRisk } = input;
  const budget = input.budget === undefined ? prior?.budget ?? 2 : input.budget;
  if ((ticket === undefined && description === undefined)
      || [ticket, description].some(v => v !== undefined && (typeof v !== 'string' || !v.trim()))
      || !positive(files) || !positive(budget)
      || ![quick, local, knownCheck, highRisk].every(v => typeof v === 'boolean')) {
    throw Error('Invalid scope, ticket or budget');
  }
  const identity = ticket ? 'ticket:' + ticket.trim() : 'description:' + description.trim();
  if (prior && (prior.identity !== identity || (!prior.taskBudget && prior.budget !== budget))) {
    throw Error('Cannot change ticket identity or budget');
  }
  const assessment = triage(input);
  const chosen = input.tier;
  if (chosen !== undefined && !tiers.includes(chosen)) throw Error('Invalid tier');
  if (chosen !== undefined && tiers.indexOf(chosen) < tiers.indexOf(assessment.recommended)) {
    throw Error('Operator tier is below the triage recommendation');
  }
  const tier = chosen ?? assessment.recommended;
  let taskBudget = prior?.taskBudget;
  if (prior) {
    // A repeated ticket may include the original ceiling, which can exceed the frozen allocation.
    if ((input.taskBudget !== undefined && !isDeepStrictEqual(input.taskBudget, taskBudget?.inputs.config))
        || (taskBudget && input.budget !== undefined && input.budget !== taskBudget.inputs.budget)) {
      throw Error('Cannot change task budget after intake');
    }
  } else if (input.taskBudget !== undefined) {
    if (tier === 'Quick') throw Error('Task budget requires Standard or Strict');
    taskBudget = createBudget(cwd, name, tier, input.taskBudget, input.budget ?? null);
  }
  const language = prior ? workflowLanguage(prior, cwd)
    : input.language === undefined ? detectLanguage(description, cwd) : validateLanguage(input.language);
  if (input.language !== undefined && input.language !== language) throw Error('Cannot change task language');
  return { identity, language, highRisk, budget: taskBudget?.calculation.limits.verify ?? budget, taskBudget, chosen, assessment, tier };
}

function intake({ identity, language, highRisk, budget, taskBudget, chosen, assessment, tier }, prior) {
  if (prior && tiers.indexOf(tier) <= tiers.indexOf(prior.tier)) {
    if (prior.triage) {
      const next = {
        recommended: assessment.recommended, effective: prior.tier,
        source: chosen === undefined ? prior.triage.source : 'operator',
        reasons: assessment.reasons, signals: assessment.signals, unknown: assessment.unknown,
      };
      const { revision, language: savedLanguage, ...old } = prior.triage;
      if (JSON.stringify(old) !== JSON.stringify(next)) prior.triage = { ...next, ...(savedLanguage && { language }), revision: revision + 1 };
    }
    return prior;
  }
  const reason = highRisk ? 'high-risk'
    : chosen !== undefined && chosen !== assessment.recommended ? 'operator-tier'
      : tier === 'Strict' ? 'triage-strict' : tier === 'Quick' ? 'small-local-known-check' : 'standard-scope';
  return {
    identity, budget, tier, reason, attempts: prior?.attempts ?? 0,
    ...(taskBudget && { taskBudget }),
    triage: {
      ...(!prior || prior.triage?.language ? { language } : {}),
      recommended: assessment.recommended, effective: tier, source: chosen === undefined ? 'recommended' : 'operator',
      reasons: assessment.reasons, signals: assessment.signals, unknown: assessment.unknown,
      revision: (prior?.triage?.revision ?? 0) + 1,
    },
  };
}

function save(file, state) {
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file);
}

// What the design agent's call used, kept with the design. Counts only: no text from the provider is stored.
function designAgentRecord(value) {
  const meter = n => n === null || (Number.isSafeInteger(n) && n >= 0);
  const keys = ['executor', 'tokens', 'costMicros', 'timeMs', 'takenMicros'];
  if (!value || typeof value !== 'object' || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))
      || !['codex', 'claude', 'cursor'].includes(value.executor) || !meter(value.tokens) || !meter(value.costMicros)
      || !meter(value.timeMs) || value.timeMs === null || !meter(value.takenMicros) || value.takenMicros === null) {
    throw Error('Invalid design agent record');
  }
  return Object.fromEntries(keys.map(key => [key, value[key]]));
}

function checkQuickCheckpoint(state) {
  const { prompt, quickCall } = state;
  // Legacy Quick prompts store limits directly. Nested limits require a schedule
  // even if all phase fields have been removed from the prompt and reservation.
  if (!Object.hasOwn(prompt ?? {}, 'limits') && !Object.hasOwn(prompt ?? {}, 'phasePlan')
      && !Object.hasOwn(quickCall ?? {}, 'phaseDigest') && !Object.hasOwn(quickCall ?? {}, 'phaseCalls')) return;
  analysisConsent(state, normalizeLimits(prompt?.limits));
  if (quickCall) validateQuickCall(state);
}

// Called under the Factory run lock. An interrupted Quick session must not be dispatched again.
export function recordQuickCall(file, call) {
  const state = load(file);
  if (state.tier !== 'Quick' || !state.prompt || state.phase !== 'quick'
      || (call.phase === 'pending' ? state.quickCall !== undefined : state.quickCall?.phase !== 'pending')) {
    throw Error('Invalid Quick session');
  }
  if (state.quickCall) checkQuickCheckpoint(state);
  state.quickCall = call;
  checkQuickCheckpoint(state);
  save(file, state);
}

function currentReport(cwd, name) {
  const result = runKit(cwd, 'hooks', 'report', '--change', name, '--json');
  return readReport(result);
}

function taskStatus(cwd, name) {
  const path = join(cwd, 'openspec/changes', name, 'tasks.md');
  if (!existsSync(path)) return 'missing';
  const tasks = [...readFileSync(path, 'utf8').matchAll(/^\s*- \[([ xX])\]/gm)];
  if (!tasks.length) return 'missing';
  return tasks.some(task => task[1] === ' ') ? 'pending' : 'done';
}

function taskPaths(cwd, name) {
  const path = join(cwd, 'openspec/changes', name, 'tasks.md');
  if (!existsSync(path)) return 0;
  const found = new Set();
  for (const line of readFileSync(path, 'utf8').matchAll(/^[ \t]*Files:[ \t]*(.+)$/gm)) {
    for (const item of line[1].split(',')) {
      const entry = item.trim().replace(/^new file:\s*/i, '').replace(/`/g, '').trim();
      if (entry && !entry.startsWith('openspec/changes/')) found.add(entry);
    }
  }
  return found.size;
}

function sameRun(state, record) {
  return Boolean(record && state.run && state.run.digest === record.digest
    && state.run.startedAt === record.startedAt);
}

function reservedFailure(cwd, name, file, factoryFile, state, result) {
  try {
    return result.passed === false && result.planDrift === false && sameRun(state, result)
      && positive(result.startedAt) && positive(result.attempts) && result.attempts === state.reservation + 1
      && isDeepStrictEqual(load(file), state) && isDeepStrictEqual(load(factoryFile), result)
      && readPlan(join(cwd, 'openspec/changes', name)).digest === result.digest;
  } catch { return false; }
}

function checkSynthesis(state, agents, reviewed) {
  if (state.prompt?.analysisDecision?.answer !== 'yes') return;
  if (!agents) throw Error('Missing analysis checkpoint');
  // During a token increase the conductor rechecks the approved plan before
  // replacing the durable budget checkpoint with its resumed code phase.
  const resumingCode = agents.phase === 'budget' && sameRun(state, agents.plan)
    && ['Implementer', 'Reviewer', 'verify'].includes(agents.budgetResume);
  // A manual review can finish an already started run after a lost code reply.
  // It must never authorize another start or resolve the outstanding charge.
  const manualVerify = reviewed && agents.phase === 'uncertain' && sameRun(state, agents.plan)
    && ['Implementer', 'Reviewer'].includes(agents.reserved);
  if (agents.taskBudget.charges[1]?.outcome !== 'ok'
      || (!resumingCode && !manualVerify && !['review', 'Implementer', 'Reviewer', 'verify'].includes(agents.phase))) {
    throw Error('In-depth planning must finish before reviewed start');
  }
}

export function workflow([action, name, ...args], {
  cwd = root, execute = (args, onFailure) => factory(args, cwd, undefined, onFailure), report = id => currentReport(cwd, id),
  prepareStore, commandPrefix = '', prompt, design, approval, onDiagnostic, nested = false,
} = {}) {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name ?? '') || name.length > 100 || name === 'archive') throw Error('Invalid name');
  const reviewed = action === 'verify' && args.length === 1 && args[0] === '--reviewed';
  if (!['intake', 'triage', 'start', 'verify', 'resume'].includes(action)
      || (action === 'intake' || action === 'triage' ? args.length !== 1 : args.length && !reviewed)) {
    throw Error('Expected intake NAME FILE.json, triage NAME FILE.json, start NAME, verify NAME [--reviewed] or resume NAME');
  }
  // Operator text always names a runnable command, also when the script is called directly.
  const shown = commandPrefix || SCRIPT_PREFIX;
  const dir = join(cwd, '.agents/factory/workflows');
  const file = join(dir, name + '.json');
  const factoryFile = join(dir, '..', name + '.json');
  const prior = existsSync(file) ? load(file) : null;
  if (prior) checkBudget(prior);
  const found = action === 'triage' || action === 'intake' ? assess(load(resolve(cwd, args[0])), prior, cwd, name) : null;
  if (action === 'triage') {
    return {
      ...(found.taskBudget && { taskBudget: found.taskBudget.calculation }),
      ...found.assessment, effective: prior && tiers.indexOf(prior.tier) > tiers.indexOf(found.tier) ? prior.tier : found.tier, current: prior?.tier ?? null,
      wouldRaise: Boolean(prior) && tiers.indexOf(found.tier) > tiers.indexOf(prior.tier), saved: false,
      operator: factoryStatus(cwd, name, { prefix: shown }),
    };
  }
  const state = action === 'intake' ? intake(found, prior) : prior;
  if (!state) throw Error('Run intake first');
  if (prior?.tier === 'Quick') checkQuickCheckpoint(prior);
  guardLive(cwd, name, shown);
  // Reject a damaged budget before even closing a stale call or lifting a hold.
  const agents = checkedAgents(cwd, name, prior);
  prepareStore?.(cwd);
  const hold = readHold(cwd, name);
  if (hold && action !== 'intake' && (nested || action !== 'resume')) {
    throw Error('Operator ' + hold + ' is active; ' + shown + 'resume ' + name + ' lifts it');
  }
  if (action === 'resume') closeStale(cwd, name);
  const quick = state.tier === 'Quick';
  const strict = state.tier === 'Strict';
  const learning = (strict || state.tier === 'Standard') && (action === 'verify' || action === 'resume');
  let failure;
  const launch = commandPrefix + 'verify ' + name + (strict ? ' --reviewed' : '');

  // Closes the call record of this verify once; a no-op for every other command.
  let settle = () => {};

  function finish(phase, next, failed = false, why) {
    state.phase = phase;
    save(file, state);
    const recordingFailed = Boolean(failure?.cases.length) && !collectCheckFailures(cwd, name, failure.cases, failure.reportFingerprint);
    settle();
    const { tier, reason, attempts, budget } = state;
    const result = { tier, reason, attempts, budget, phase, next, failed };
    if (approval && failure && currentApproval(cwd, name, agents, state.run)) {
      result.confirmedFailure = true;
      if (failure.diagnostic) onDiagnostic?.(failure.diagnostic);
    }
    if (state.taskBudget) result.taskBudget = state.taskBudget.calculation;
    if (state.triage) {
      result.triage = state.triage;
      const declared = state.triage.signals?.files;
      if (Number.isSafeInteger(declared) && taskPaths(cwd, name) > declared) {
        result.retriage = 'Task files exceed declared scope; repeat intake with updated facts';
      }
    }
    if (hold && action === 'resume') clearHold(cwd, name);
    result.operator = factoryStatus(cwd, name, { prefix: shown, reason: why });
    if (nested && recordingFailed) result.learningWarning = true;
    return learning && !nested ? withLearning(cwd, result, recordingFailed) : result;
  }

  function fresh(record, expected) {
    if (!positive(state.attempts) || !positive(expected) || record.attempts !== expected || record.passed !== true || record.planDrift !== false
        || !positive(record.startedAt) || !matchesEvidence(name, record.evidence, report(name))) return false;
    return currentPlan(join(cwd, 'openspec/changes', name), record.digest)
      && existsSync(factoryFile) && isDeepStrictEqual(load(factoryFile), record);
  }

  function quickPass() {
    const checks = report(name)?.checks;
    return Array.isArray(checks) && checks.some(c => c?.scope === 'full')
      && checks.every(c => c?.status === 'PASS');
  }

  const cycle = state.prompt?.cycle === 1;
  const changeDir = join(cwd, 'openspec/changes', name);
  const stale = () => finish('inspect', 'Inspect stale review or verification evidence', true, 'plan-changed');

  function completion(record) {
    const tasks = taskStatus(cwd, name);
    if (cycle) {
      if (!currentApproval(cwd, name, agents, state.run)) return stale();
      try {
        if (tasks === 'pending' && !readHold(cwd, name)) closeVerification(changeDir);
        else if (tasks !== 'done') return finish('verified', shown + 'prompt --continue ' + name);
        checkProgress(changeDir, true);
      } catch { return stale(); }
      if (!fresh(record, state.success) || !currentApproval(cwd, name, agents, state.run)) return stale();
      return finish('human-pr', 'Human PR review');
    }
    if (tasks === 'done') return finish('human-pr', 'Human PR review');
    if (tasks === 'pending') return finish('verified', 'Complete remaining tasks and ' + commandPrefix + 'resume ' + name);
    return finish('inspect', 'Inspect missing tasks', true, 'tasks-missing');
  }

  if (state !== prior) {
    if (prior?.design) state.design = prior.design;
    if (prompt && !prior) {
      state.prompt = prompt;
      if (design) {
        const digest = designDigest(join(cwd, 'openspec/changes', name));
        if (!digest) throw Error('Missing captured design');
        state.design = { source: design.source, assets: design.assets, warnings: design.warnings.length, digest,
          ...(design.agent && { agent: designAgentRecord(design.agent) }) };
      }
      if (Object.hasOwn(prompt, 'limits') || Object.hasOwn(prompt, 'phasePlan') || Object.hasOwn(prompt, 'analysisDecision')) {
        analysisConsent(state, normalizeLimits(prompt.limits));
      }
    }
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    return quick ? finish('quick', '/opsx:quick ' + name) : finish('proposal', '/opsx:propose ' + name);
  }
  if (quick) {
    if (action === 'start' || action === 'verify') throw Error('Quick owns start and verification');
    if (taskStatus(cwd, name) === 'done' && quickPass()) return completion();
    if (state.quickCall) return finish('quick', 'Inspect Quick evidence without replay: ' + shown + 'report ' + name);
    return finish('quick', '/opsx:quick ' + name);
  }

  if (action === 'start' || action === 'verify') {
    checkDesign(join(cwd, 'openspec/changes', name), state.design);
    checkSynthesis(state, agents, reviewed);
  }
  if (cycle && action === 'verify' && !approval) throw Error('Use factory prompt --continue for automatic review');
  if (action === 'start') {
    if (cycle && (!agents?.approvedDigest || !currentPlan(changeDir, agents.approvedDigest))) {
      throw Error('Independent plan review required');
    }
    const started = execute(['start', name]);
    if (!sameRun(state, started)) {
      state.run = { digest: started.digest, startedAt: started.startedAt };
      delete state.reservation;
      delete state.success;
    }
  }
  if (!state.run) {
    if (action === 'verify') throw Error('Reviewed start required');
    if (state.prompt?.analysisDecision?.answer === 'yes') return finish('proposal', shown + 'status ' + name);
    return finish('proposal', '/opsx:propose ' + name);
  }
  const record = existsSync(factoryFile) ? load(factoryFile) : null;
  if (!sameRun(state, record)) return finish('inspect', 'Check plan and repeat ' + commandPrefix + 'start ' + name, true, 'plan-changed');

  // A reservation belongs only to the very next invocation on this run.
  const interrupted = state.reservation !== undefined;
  const expected = interrupted ? nextAttempt(state.reservation) : state.success;
  if (positive(expected) && record.attempts === expected && record.passed === true && taskStatus(cwd, name) === 'missing') {
    return finish('inspect', 'Inspect missing tasks', true, 'tasks-missing');
  }
  // A finished hand-off stays finished while the approved code and plan are unchanged. The evidence report below also
  // binds the git HEAD and the environment of the asking process, so a commit or another shell must not withdraw it.
  if (cycle && !interrupted && state.phase === 'human-pr' && positive(expected) && record.attempts === expected
      && record.passed === true && record.planDrift === false && positive(record.startedAt)
      && taskStatus(cwd, name) === 'done' && currentPlan(changeDir, record.digest)
      && currentApproval(cwd, name, agents, state.run)) {
    return finish('human-pr', 'Human PR review');
  }
  if (fresh(record, expected)) {
    state.success = expected;
    delete state.reservation;
    return completion(record);
  }
  if (cycle && state.success) return stale();
  // A budget-only task never exhausts verification by count; the ceiling, the pause and the no-progress stop bound it.
  const budgetOnly = state.prompt?.automation?.budgetOnly === true;
  if (interrupted && state.attempts >= state.budget && !budgetOnly) {
    return finish('exhausted', 'Inspect interrupted verification and exhausted budget', true, 'interrupted-exhausted');
  }
  if (interrupted && action !== 'verify') {
    return finish('inspect', 'Inspect interrupted verification before another explicit ' + launch, true, 'interrupted');
  }
  delete state.success;
  if (state.attempts >= state.budget && !budgetOnly) return finish('exhausted', 'Review exhausted verification budget', true);
  if (taskStatus(cwd, name) !== 'pending') {
    return finish('inspect', 'Restore a pending task and verify the active plan', true, 'no-pending-task');
  }
  if (action !== 'verify') {
    return state.attempts === 0 || action === 'start'
      ? finish('apply', '/opsx:apply ' + name)
      : finish('retry', 'Inspect evidence before ' + launch);
  }
  if (approval) {
    const owner = callInfo(cwd, name);
    if (!owner.mine || !owner.open || !cycle || !sameRun(state, agents?.plan)
        || !isDeepStrictEqual(agents.approval, approval) || !currentApproval(cwd, name, agents, state.run)) {
      throw Error('Current independent review required');
    }
  }
  if (strict && !reviewed && !approval) throw Error('Strict requires independent review and --reviewed');
  // The record of this call exists before the attempt is reserved; another unclosed call refuses here.
  const end = approval ? () => {} : markRunning(cwd, name, 'verify', shown);
  // The record stays open until the result is saved, so status never shows a finished check as interrupted.
  settle = () => {
    settle = () => {};
    end();
  };
  try {
    state.attempts++;
    state.reservation = record.attempts;
    state.phase = 'verifying';
    save(file, state);
    const reserved = learning && Number.isSafeInteger(state.reservation) && state.reservation >= 0;
    const result = execute(['verify', name], reserved ? proof => { failure = proof; } : undefined);
    if (failure && !reservedFailure(cwd, name, file, factoryFile, state, result)) failure = null;
    const expectedAttempt = nextAttempt(state.reservation);
    delete state.reservation;
    if (!sameRun(state, result) || !fresh(result, expectedAttempt)) {
      return finish('failed', 'Inspect factory evidence and ' + commandPrefix + 'resume ' + name, true);
    }
    state.success = result.attempts;
    return completion(result);
  } finally {
    settle();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if ((args[0] === 'intake' || args[0] === 'triage') && args[2]) args[2] = resolve(args[2]);
    const result = workflow(args);
    console.log(JSON.stringify(result));
    printLearning(result);
    console.error(result.operator.line);
    if (result.failed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    console.error(operatorFor(root, process.argv[3], { prefix: SCRIPT_PREFIX }).line);
    process.exitCode = 1;
  }
}
