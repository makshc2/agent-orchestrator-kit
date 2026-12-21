import { codexProjection } from './factory-projection.mjs';
import { captureBaseline, reviewBoundary, retryPolicy, retryCounts, maxRounds, maxPlanningRepairs, retryPlan, affordable, remember, projectChecks, evidenceNote, reviewFailures, MAX_REVIEW_FAILURES, STALL_THRESHOLD, isBudgetOnly } from './factory-retries.mjs';
import { NOTICE_THRESHOLDS, ceilingReport, dueNotices, isUnlimited, pauseFor, usdCeiling } from './factory-ceiling.mjs';
import { providerTimeout, spawnProvider } from './factory-timeout.mjs';
import { preflight } from './factory-auth.mjs';
import { draft, recordReview, checkProgress, unfinishedTasks, handoffContext, bindDiagnostic, currentDiagnostic, codeSnapshot, currentApproval, planFingerprint, APPROVAL_BASIS } from './factory-cycle.mjs';
import { readVerifierConfig } from '../bin/hooks/workflow/evidence.js';
import { currentPlan } from './factory.mjs';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  advisoryBudget, allowance, analysisConsent, analysisReport, analysisAllocation, checkBudget, checkedAgents, effectiveLimits,
  normalizeLimits, projectionHistory, raisedCeilingLimits, raisedTokenLimits, synthesisMeasurement, unacceptedSpecReview, validateAnalysis, validateCharges,
} from './factory-task-budget.mjs';
import { analyze } from './factory-analysis.mjs';
import { finalUntested, parseUntested, recordUntested } from './factory-untested.mjs';
import { logFailure } from './factory-failure-log.mjs';
import { analysisSummaryReason, validAnalysisReason } from './factory-analysis-reply.mjs';
import { workflowLanguage } from './factory-language.mjs';
import { adapterEnvironment } from './factory-agent-messages.mjs';
import { workflow } from './factory-workflow.mjs';
import { checkDesign, designChanged } from './factory.mjs';
import { executorLabel, openJournal } from './factory-live.mjs';
import { dispatchProvider, installedProviders, kitVersion, loadProviders, supportsAnalysis } from './factory-providers.mjs';
import { allocation, codexEstimate, launchReport, spending } from './factory-usd.mjs';
import { findingCandidates, withLearning, printLearning } from '../bin/factory-learning.js';
import { validObservations } from '../bin/learning-store.js';
import { codexCostMicros, codexPricingFor } from '../bin/openai-cost-estimate.js';
import {
  codexArgs, phaseCharge, phasePlanFor, phaseRow, PhaseUnavailable, validatePhaseCalls, validatePhasePlan,
} from './factory-phase-models.mjs';
import { SCRIPT_PREFIX, fixablePlan, learningQuestions, markRunning, operatorFor, readHold, validName } from './factory-status.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const hash = value => createHash('sha256').update(value).digest('hex');
const count = value => Number.isSafeInteger(value) && value >= 0;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const meters = ['tokens', 'costMicros'];
// The review findings a run holds for the person's answer at human review.
const MAX_CANDIDATES = 5;

// Local checks and full verification have separate streaks. A different failing
// check, exit code or location starts a new streak even when the code changed.
function failureStreak(previous, diagnostic) {
  const { check, exitCode, category, locations, omitted } = diagnostic;
  const signature = hash(JSON.stringify([check, exitCode, category, locations, omitted]));
  return { signature, repeats: previous?.signature === signature ? previous.repeats + 1 : 1 };
}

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
  const r = data.Reviewer.attempts - (run.specRounds?.length ?? 0) - reviewFailures(run).length + (run.unreviewed?.length ?? 0);
  // A reserve can leave no allowance even for the first planning call.
  const beforeLaunch = run.phase === 'budget' && !i && run.planningRepairs === 0
    && (run.analysis ? !data.Architect.attempts && !analysisAllocation(allowance(limits, run, 'Architect'), limits, run)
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
  if (!phases.includes(run?.phase) || !count(run.repairs) || run.repairs > maxRounds(run, limits)
      || (run.planningRepairs !== undefined && (!count(run.planningRepairs) || run.planningRepairs > maxPlanningRepairs(run)))
      || !run.usage || Object.keys(run.usage).length !== 2
      || meters.some(key => run.usage[key] !== null && !count(run.usage[key]))) {
    throw Error('Invalid checkpoint');
  }
  validateAnalysis(run, intake);
  if (run.byRole !== undefined) validateBreakdown(run, limits);
  else if (limits.roles || limits.reviewerReserve) throw Error('Invalid legacy checkpoint');
  if (run.binding !== binding || !isDeepStrictEqual(run.phasePlan, phasePlan) || !isDeepStrictEqual(run.codexPricing, codexPricing)) throw Error('Binding changed');
  // A budget-only task may also pause before an Architect repair ('planning', its findings in pendingFeedback).
  if (run.budgetResume !== undefined && (!snapshot || run.phase !== 'budget'
      || !(['review', 'Implementer', 'Reviewer', 'verify'].includes(run.budgetResume)
        || (run.budgetResume === 'planning' && isBudgetOnly(run))))) throw Error('Invalid budget stop');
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
  if (run.spendNotices !== undefined && !(isBudgetOnly(run) && isUnlimited(run.taskBudget?.effectiveLimits)
      && Array.isArray(run.spendNotices) && run.spendNotices.length > 0
      && run.spendNotices.every((usd, i) => NOTICE_THRESHOLDS.includes(usd) && usd > (run.spendNotices[i - 1] ?? 0)))) {
    throw Error('Invalid checkpoint');
  }
  // Review findings held for the person's answer: a few distinct, valid observations, never anything else.
  if (run.learningCandidates !== undefined && !(Array.isArray(run.learningCandidates)
      && run.learningCandidates.length <= MAX_CANDIDATES && validObservations(run.learningCandidates)
      && run.learningCandidates.every(item => item.kind === 'review'))) throw Error('Invalid checkpoint');
  const fingerprint = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
  if (run.planStall !== undefined && !fingerprint(run.planStall)) throw Error('Invalid checkpoint');
  if (run.rejectedPlans !== undefined && !(isBudgetOnly(run) && Array.isArray(run.rejectedPlans)
      && run.rejectedPlans.length <= run.planningRepairs && run.rejectedPlans.every(fingerprint))) {
    throw Error('Invalid checkpoint');
  }
  for (const stall of [run.verifyStall, run.checkStall]) {
    if (stall !== undefined && !(isBudgetOnly(run) && fields(stall, ['signature', 'repeats'])
        && fingerprint(stall.signature) && Number.isSafeInteger(stall.repeats)
        && stall.repeats >= 1 && stall.repeats <= STALL_THRESHOLD)) throw Error('Invalid checkpoint');
  }
  if (run.phase === 'uncertain') {
    if (!['Architect', 'Implementer', 'Reviewer'].includes(run.reserved)) throw Error('Invalid checkpoint');
    return run;
  }
  if (run.reserved !== undefined || !text(run.previous, 4096)) throw Error('Invalid checkpoint');
  // A held plan repair can continue only while a planning repair is left.
  if (run.phase === 'planning' && !(run.planningRepairs < maxPlanningRepairs(run))) throw Error('Invalid planning checkpoint');
  if (['review', 'planning', 'planning-blocked'].includes(run.phase)) {
    if (run.plan || run.repairs || run.implementer) throw Error('Invalid planning checkpoint');
  } else if (run.phase !== 'budget' && (!text(run.plan?.digest, 128)
      || !count(run.plan.startedAt) || !text(run.implementer, 128))) {
    throw Error('Invalid code checkpoint');
  }
  return run;
}

function dispatch(cwd, adapter, { language, ...request }, timeout) {
  const child = spawnProvider(process.execPath, [adapter], {
    cwd, env: adapterEnvironment(process.env, language), input: JSON.stringify(request), encoding: 'utf8', timeout,
    maxBuffer: 64 * 1024, killSignal: 'SIGKILL', shell: false,
  }, adapter === join(root, 'scripts/factory-codex-adapter.mjs'));
  if (child.error?.code === 'ETIMEDOUT') {
    throw Object.assign(Error('Adapter timed out'), { diagnostic: { reason: 'ETIMEDOUT', exitCode: null } });
  }
  if (child.error || child.status !== 0) throw Object.assign(Error('Adapter did not finish'), { diagnostic: child.diagnostic });
  const reply = JSON.parse(child.stdout);
  if (!text(reply?.agent, 128) || !text(reply.summary, 4096)
      || meters.some(key => reply[key] !== null && !count(reply[key]))) {
    throw Error('Invalid reply');
  }
  return reply;
}

// An internal error is logged by its fixed code or, if it carries none, by a plain message that holds no data.
function failureReason(error) {
  if (typeof error?.diagnostic?.reason === 'string') return error.diagnostic.reason;
  return typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error.code) ? error.code : 'ERROR';
}

function safeMessage(error) {
  const message = error?.message;
  return typeof message === 'string' && /^[A-Za-z][A-Za-z0-9 .:,'()\/-]{0,100}$/.test(message) ? message : undefined;
}

function result(phase, run, next) {
  const limits = run?.taskBudget?.effectiveLimits;
  const unreported = run?.phase === 'uncertain' && limits?.initialCostMicros
    && run.taskBudget.charges.length < roles.reduce((sum, role) => sum + run.byRole[role].attempts, 0);
  const estimate = codexEstimate(run);
  const usd = limits?.initialCostMicros && spending(limits, unreported ? null : run.usage.costMicros, estimate,
    Boolean(run.taskBudget.operatorCosts));
  // An unlimited task reports the spend notices it announced; a capped task has none.
  if (usd && isBudgetOnly(run) && isUnlimited(limits)) usd.notices = run.spendNotices ?? [];
  // What the agents could not check themselves is shown with a finished task. It is information and never a stop.
  const untested = phase === 'human-pr' ? finalUntested(run) : [];
  // The held review findings are questions for the person at human review, never before.
  const questions = phase === 'human-pr' ? learningQuestions(run) : [];
  // A resumable pause of a budget-only task reports what was spent and what the next round needs.
  const ceilingPause = phase === 'budget' && run?.budgetResume !== undefined && limits ? ceilingReport(run, limits) : null;
  return { phase, usage: run?.usage ?? null, byRole: run?.byRole ?? null, next,
    ...(ceilingPause && { ceilingPause }),
    ...(run?.analysis && { analysis: analysisReport(run) }),
    ...(usd && { usd }), ...(estimate && { codexEstimate: estimate }), ...(untested.length && { untested }),
    ...(questions.length && { learningQuestions: questions }) };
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

// The plan check report carries every validator line, so a large plan can pass 64 KiB. The architect still reads
// at most 4096 characters of it (boundedFeedback); only a report beyond this size counts as unusable.
const REPORT_BYTES = 4 * 1024 * 1024;

function checkTier1(cwd, name) {
  return spawnSync(process.execPath, [
    join(root, 'bin/agent-orchestrator.js'), 'gate-check', '--review', name, '--json',
  ], {
    cwd, shell: false, timeout: 90000, killSignal: 'SIGKILL', maxBuffer: REPORT_BYTES,
    // Tier 1 reads the first validation line. Keep npm notices from masking it.
    env: { ...process.env, npm_config_offline: 'true', npm_config_loglevel: 'error',
      OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1' },
  });
}

// Whole findings, in order, within the limit of `previous`. What does not fit is counted instead of cut, and the
// check runs again after the repair, so the rest is reported then.
export function boundedFeedback(findings, limit = 4096) {
  const all = findings.join('\n');
  if (all.length <= limit) return all;
  const note = left => '\n[' + left + ' more ' + (left === 1 ? 'finding' : 'findings') + ' not shown. The check runs again after this repair.]';
  const room = limit - note(findings.length).length;
  const kept = [];
  let size = -1;
  for (const finding of findings) {
    if (size + 1 + finding.length > room) continue;
    kept.push(finding);
    size += 1 + finding.length;
  }
  if (kept.length) return kept.join('\n') + note(findings.length - kept.length);
  // Not even one finding fits: show the start of the first one.
  const tail = findings.length > 1 ? note(findings.length - 1) : '';
  return findings[0].slice(0, limit - tail.length - 12).replace(/[\uD800-\uDBFF]$/, '') + ' [truncated]' + tail;
}

// Empty feedback means green. Null means the report cannot be trusted.
function planningFeedback(checkPlan, cwd, name, journal) {
  note(() => journal?.checkOpen());
  try {
    const { status, error, signal, stdout, stderr = '' } = checkPlan(cwd, name);
    if (error || signal || Buffer.byteLength(stdout) > REPORT_BYTES || Buffer.byteLength(stderr) > REPORT_BYTES) return null;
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
    const feedback = boundedFeedback(findings);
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
  const counts = retryCounts(run, limits);
  if (counts.repairs >= counts.maxRepairs) return 'blocked';
  if (!affordable(run, limits)) {
    run.stopReason = 'reserve';
    return 'blocked';
  }
  run.repairs++;
  return 'Implementer';
}

// A budget-only task whose unknown cost cannot take an estimate keeps a terminal stop that says why.
function unknownCostStop(run) {
  if (!isBudgetOnly(run) || run.phase !== 'budget' || run.budgetResume !== undefined || run.usage?.costMicros !== null) return null;
  if (run.phasePlan) return 'Unknown cost under a Codex phase schedule: its phase sums must match the reported usage, so the stop stays';
  return run.analysis && run.byRole.Architect.attempts === 1
    ? 'Unknown cost in the Strict analysis stage: an analysis cannot resume, so the stop stays' : null;
}

function handoff(run, name, tier, prefix = SCRIPT_PREFIX) {
  const next = {
    review: '/opsx:review ' + name,
    verify: prefix + 'verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
    uncertain: 'Inspect reserved launch without replay',
    'planning-blocked': 'Inspect local Tier 1 validation and planning attempts',
    blocked: run.incomplete ? 'Repair allowance exhausted. Open tasks ' + run.incomplete.join(', ')
      : 'Inspect reviewer identity or exhausted repair allowance',
    budget: unknownCostStop(run) ?? 'Inspect usage limits before further work',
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

function collectAnalysis(replies, caps, pricing, journal, events, ends = []) {
  const sessions = new Set();
  const proposals = [];
  const overflow = new Set();
  let usage = { tokens: 0, costMicros: 0 };
  const items = replies.map((reply, index) => {
    if (reply) {
      if (pricing) reply.costMicros = codexCostMicros(reply, pricing);
      note(() => journal?.callClosed({
        total: reply.tokens, in: reply.inputTokens, out: reply.outputTokens, cached: reply.cacheReadTokens,
      }, events[index], ends[index]));
    } else note(() => journal?.callUnknown(events[index], ends[index]));
    const tokens = reply?.tokens ?? null;
    const costMicros = reply?.costMicros ?? null;
    const item = { slot: index + 1, tokens, costMicros, outcome: 'unknown' };
    usage = account(usage, item, overflow);
    if (reply) {
      const id = reply.fingerprint ?? (text(reply.agent, 128) && hash(reply.agent.trim()));
      let invalidReason;
      if (reply.usageOnly) {
        invalidReason = validAnalysisReason(reply.invalidReason) ? reply.invalidReason : 'INVALID_RESPONSE';
      } else if (!id) {
        invalidReason = 'INVALID_SESSION_ID';
      } else if (sessions.has(id)) {
        invalidReason = 'DUPLICATE_SESSION_ID';
      } else {
        invalidReason = analysisSummaryReason(reply.summary);
      }
      if (invalidReason) {
        item.outcome = 'invalid';
      } else {
        sessions.add(id);
        proposals.push(reply.summary);
        item.outcome = 'ok';
      }
      if (meters.some(k => caps[k] !== undefined && (item[k] === null || item[k] > caps[k]))) {
        item.outcome = 'budget';
      }
      if (item.outcome === 'invalid') item.invalidReason = invalidReason;
    }
    return item;
  });
  const over = overflow.size || items.some(item => item.outcome === 'budget'
    || meters.some(k => caps[k] !== undefined && usage[k] === null));
  return { items, usage, over, sessions, proposals };
}

// The whole options object is kept, so that a raised ceiling can continue in the same command.
function conduct(argv, options = {}) {
  let {
    cwd = root, timeout, prechecked = false, start = workflow, checkPlan = checkTier1, commandPrefix = SCRIPT_PREFIX, journal = null, progress: onProgress,
    providers = false, raiseTokens, raiseCeiling, unmeasuredCost, extension, reviewBaseline, resumeSynthesis, confirmedPlan, confirmedAnalysis, now = () => performance.now(), learning, projection,
  } = options;
  timeout = providerTimeout(timeout);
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
  let upgrade = saved?.extension ? saved.automation : null;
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
      parts.push('analysis-v1', decision.offerDigest, kitVersion(), binary);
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
    if (intake.prompt?.cycle === 1) {
      const installed = installedProviders();
      const binaries = roles.map(role => installed[map.routes[role].provider]);
      if (hash(JSON.stringify(binaries)) !== intake.prompt.binaryDigest) throw Error('Provider executable changed');
      parts.push('cycle-v1', intake.prompt.binaryDigest);
      if (upgrade || intake.prompt.automation) {
        const policy = upgrade ?? intake.prompt.automation;
        const only = !upgrade && policy.budgetOnly === true;
        const expected = only ? retryPolicy(cwd, undefined, name, true) : retryPolicy(cwd, policy.maxRepairs, name);
        if (!isDeepStrictEqual(policy, expected)) throw Error('Project checks changed');
        parts.push(upgrade ? 'extended-v1' : only ? 'budget-only-v1' : 'adaptive-v1', policy);
      }
    }
    if (!legacy) parts.push('byRole');
    return {
      language, intake, snapshot, map, budget, codexPricing, phasePlan, decision,
      limits, binding: hash(JSON.stringify(parts)),
    };
  }
  const context = inspect();
  const { intake: { identity, tier, phase }, snapshot, map, budget } = context;
  let { binding } = context;
  const timeLimit = advisoryBudget(snapshot) ? Infinity : snapshot?.calculation.limits.timeMs;
  const state = saved === undefined ? null : loadRun(saved, context);
  if (state && (state.providers === true) !== providers) throw Error('Provider mode changed');
  if (!state && phase !== 'proposal') throw Error('Expected proposal intake');
  const limits = state?.taskBudget?.effectiveLimits ?? context.limits;
  const automatic = context.intake.prompt?.cycle === 1;
  if (automatic && onProgress && ['Standard', 'Strict'].includes(tier)) {
    note(() => journal?.observe(onProgress, context.language));
  }
  const changeDir = join(cwd, 'openspec/changes', name);
  const run = state ?? {
    ...(automatic && { specRounds: [] }),
    ...(context.intake.prompt?.automation && { automation: context.intake.prompt.automation }),
    ...(context.decision && { analysis: { offerDigest: context.decision.offerDigest, slots: [1, 2, 3] } }),
    ...(context.codexPricing && { codexPricing: context.codexPricing }),
    ...(phasePlan && { phasePlan, phaseCalls: [] }),
    ...(providers && { providers: true }),
    ...(budget && { taskBudget: { ...budget, charges: [], ...(snapshot.version === 3 && { calls: [] }) }, timeMs: 0 }),
    byRole: Object.fromEntries(roles.map(role => [role, { attempts: 0, tokens: 0, costMicros: 0 }])),
    binding, phase: 'Architect', usage: { tokens: 0, costMicros: 0 }, previous: null, repairs: 0, planningRepairs: 0,
  };
  mkdirSync(join(dir, 'agents'), { recursive: true, mode: 0o700 });

  let verification = context.intake;
  const history = automatic && phasePlan && snapshot
    ? projectionHistory(cwd, name, tier, snapshot.inputs.config.profile.executors) : [];
  function updateProjection(finished = false, checked = run) {
    if (!automatic || !phasePlan) return;
    const pending = checked.phase === 'uncertain' && validatePhaseCalls(checked).length > 0;
    projection.value = codexProjection(phasePlan, limits, {
      history, run: checked, workflow: verification, finished, unknown: pending,
    });
    note(() => journal?.projection(projection.value));
  }
  projection.update = updateProjection;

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
    if (run.phase !== 'uncertain') updateProjection();
  }

  function approvedStart() {
    if (automatic && (!run.approvedDigest || !currentPlan(changeDir, run.approvedDigest))) throw Error('Plan changed');
    const gate = start(['start', name], { cwd });
    const plan = read(intakeFile).run;
    if (gate.failed || gate.phase !== 'apply' || !plan?.digest || !count(plan.startedAt)) throw Error('Check reviewed workflow start');
    if (run.plan && (run.plan.digest !== plan.digest || run.plan.startedAt !== plan.startedAt)) throw Error('Inspect changed plan');
    return { digest: plan.digest, startedAt: plan.startedAt };
  }

  if (!state && run.automation) run.baseline = captureBaseline(cwd, name);
  if (reviewBaseline) {
    if (!automatic || !state || !run.automation || run.baseline || run.phase !== 'Reviewer'
        || readHold(cwd, name) || !currentPlan(changeDir, run.approvedDigest)) throw Error('Invalid review boundary');
    run.baseline = captureBaseline(cwd, name, resolve(cwd, reviewBaseline));
    save();
  }
  // Only an explicit continuation can extend a pre-policy review stop.
  // Preserve the original schedule, ledger, snapshot, provider identities and USD cap.
  if (extension) {
    const last = run.taskBudget?.calls?.at(-1);
    const rejected = (run.phase === 'blocked' && run.reviewRejected === true)
      || (run.phase === 'budget' && run.previous === 'Budget stop' && !run.budgetResume);
    if (!state || !automatic || run.automation || !advisoryBudget(snapshot) || phase !== 'apply'
        || !rejected || !limits.repairs || run.repairs !== limits.repairs || !limits.initialCostMicros
        || extension.ceilingUsd !== limits.costMicros / 1e6 || !text(extension.feedback, 4096)
        || !count(run.usage.costMicros) || run.usage.costMicros >= limits.costMicros
        || last?.role !== 'Reviewer' || last.kind !== 'linked' || !count(last.costMicros)
        || run.taskBudget.calls.slice(0, -1).some(call => call.fingerprint === last.fingerprint)
        || run.approvedDigest !== run.plan?.digest || !currentPlan(changeDir, run.approvedDigest)
        || readHold(cwd, name) || context.intake.attempts >= context.intake.budget
        || context.intake.reservation !== undefined || context.intake.success !== undefined) {
      throw Error('Not an extendable review stop');
    }
    checkProgress(changeDir);
    upgrade = run.automation = retryPolicy(cwd, undefined, name);
    run.extension = true;
    const counts = retryCounts(run, limits);
    if (counts.repairs >= counts.maxRepairs || !affordable(run, limits)) throw Error('Insufficient reserve');
    if (run.reviewRejected) remember(run, 'review', run.previous);
    delete run.reviewRejected;
    run.previous = extension.feedback;
    remember(run, 'external-review', run.previous, codeSnapshot(cwd, name));
    run.repairs++;
    run.phase = 'Implementer';
    run.binding = binding = inspect().binding;
    save();
  }

  if (raiseCeiling !== undefined) {
    // A refusal is a result with a code and changes nothing; a throw would become a generic blocked run.
    const refuse = (refusal, text) => ({ ...result(run.phase, run, text), refusal });
    if (!state || !automatic || !isBudgetOnly(run)) return refuse('NOT_PAUSED', 'Only a paused automatic task takes a ceiling raise');
    if (isUnlimited(limits)) return refuse('ALREADY_UNLIMITED', 'The ceiling is already unlimited');
    if (run.phase !== 'budget' || run.budgetResume === undefined) return refuse('NOT_PAUSED', 'The task is not paused at its ceiling');
    if (readHold(cwd, name)) return refuse('HELD', 'Lift the operator hold first');
    if (run.usage.costMicros === null) return refuse('UNKNOWN_SPEND', 'Record the unknown cost first');
    if (!(raiseCeiling > limits.costMicros)) return refuse('NOT_ABOVE_CEILING', 'The new ceiling must be above the current one');
    if (!(raiseCeiling > run.usage.costMicros)) return refuse('NOT_ABOVE_SPENT', 'The new ceiling must be above the spend');
    const after = run.taskBudget.charges.length;
    // A raise that was too small paused again before any call: the new one takes its place, one raise per call.
    const raises = (run.taskBudget.ceilingRaises ?? []).filter(entry => entry.after !== after);
    run.taskBudget.ceilingRaises = [...raises, { after, costMicros: raiseCeiling }];
    run.taskBudget.effectiveLimits = raisedCeilingLimits(limits, raiseCeiling);
    // A task raised to unlimited announces only the thresholds still ahead.
    const passed = isUnlimited(run.taskBudget.effectiveLimits) ? dueNotices(run.usage.costMicros) : [];
    if (passed.length) run.spendNotices = passed;
    run.phase = run.budgetResume;
    delete run.budgetResume;
    validateCharges(run, snapshot);
    save();
    return conduct(argv, { ...options, raiseCeiling: undefined });
  }

  if (unmeasuredCost !== undefined) {
    // The operator's estimate of the one call that reported no cost. Like a raise, a refusal changes nothing.
    const refuse = (refusal, text) => ({ ...result(run.phase, run, text), refusal });
    if (!state || !automatic || !isBudgetOnly(run)) return refuse('UNSUPPORTED', 'Only a budget-only automatic task takes an estimate of an unknown cost');
    const unsupported = unknownCostStop(run);
    if (unsupported) return refuse('UNSUPPORTED', unsupported);
    const estimated = new Set((run.taskBudget.operatorCosts ?? []).map(entry => entry.index));
    const open = run.taskBudget.charges.flatMap((charge, index) => charge.costMicros === null && !estimated.has(index) ? [index] : []);
    if (run.phase !== 'budget' || run.budgetResume === undefined || run.usage.costMicros !== null || open.length !== 1) {
      return refuse('NOT_UNKNOWN_COST', 'The task is not paused for an unknown cost');
    }
    run.taskBudget.operatorCosts = [...(run.taskBudget.operatorCosts ?? []), { index: open[0], costMicros: unmeasuredCost }];
    // The sums take the estimate; the charge and its call evidence keep null.
    const estimates = new Map(run.taskBudget.operatorCosts.map(entry => [entry.index, entry.costMicros]));
    const spent = { Architect: run.synthesisReconciled?.costMicros ?? 0, Implementer: 0, Reviewer: 0 };
    run.taskBudget.charges.forEach((charge, index) => { spent[charge.role] += charge.costMicros ?? estimates.get(index); });
    for (const role of roles) run.byRole[role].costMicros = count(spent[role]) ? spent[role] : null;
    const total = roles.reduce((sum, role) => sum + spent[role], 0);
    run.usage.costMicros = count(total) ? total : null;
    run.phase = run.budgetResume;
    delete run.budgetResume;
    validateCharges(run, snapshot);
    save();
    return conduct(argv, { ...options, unmeasuredCost: undefined });
  }

  if (raiseTokens !== undefined) {
    const legacyPlan = !automatic && !run.analysis && phase === 'proposal' && run.byRole?.Architect.attempts > 0 && !run.byRole.Implementer.attempts;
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

  // Older releases ended a charged spec review without an accepted reply as `uncertain`, for good.
  // Its cost is on record, so the reservation is closed and the review is asked once more.
  if (state && automatic && resumeSynthesis === undefined && unacceptedSpecReview(run) && !readHold(cwd, name)) {
    (run.specFailures ??= []).push({ attempt: run.specRounds.length, reason: 'REPLY_NOT_RECORDED' });
    run.specRetry = run.byRole.Architect.attempts;
    run.phase = 'review';
    run.previous = 'Spec review reply was not accepted (REPLY_NOT_RECORDED). Asking once more.';
    delete run.reserved;
    save();
    logFailure(cwd, name, { role: 'Reviewer', phase: 'spec-review', attempt: run.specRounds.length, reason: 'REPLY_NOT_RECORDED', retry: true });
  }

  let synthesis;
  if (resumeSynthesis !== undefined) {
    const uk = context.language === 'uk';
    if (!state || !automatic || phase !== 'proposal' || !run.synthesisCheckpoint || readHold(cwd, name)) {
      return result('blocked', run, uk ? 'Немає доступного checkpoint синтезу.' : 'No resumable synthesis checkpoint.');
    }
    const needsReconciliation = run.byRole.Architect.attempts === 2;
    const { confirm } = resumeSynthesis;
    const reconciliation = run.pendingSynthesisUsage ?? resumeSynthesis.reconciliation;
    if (run.pendingSynthesisUsage && resumeSynthesis.reconciliation !== undefined
        && !isDeepStrictEqual(run.pendingSynthesisUsage, resumeSynthesis.reconciliation)) {
      return result('blocked', run, uk ? 'Дані звірки відрізняються від запису провайдера.' : 'Reconciliation differs from recorded provider usage.');
    }
    if (needsReconciliation && reconciliation === undefined) {
      return result('synthesis-reconciliation', run, uk
        ? 'Звірте витрати попереднього синтезу й передайте reconciliation з полями tokens, costMicros і timeMs.'
        : 'Reconcile the previous synthesis and submit reconciliation with tokens, costMicros and timeMs.');
    }
    if (needsReconciliation ? !synthesisMeasurement(reconciliation) : reconciliation !== undefined) {
      return result('blocked', run, uk ? 'Некоректні дані звірки синтезу.' : 'Invalid synthesis reconciliation.');
    }
    const usage = needsReconciliation ? account(run.usage, reconciliation) : run.usage;
    const architect = { ...run.byRole.Architect, ...usage, attempts: 1 };
    const timeMs = run.timeMs + (reconciliation?.timeMs ?? 0);
    const remaining = allowance(limits, { ...run, usage, byRole: { ...run.byRole, Architect: architect } }, 'Architect');
    if (!count(timeMs) || timeMs >= timeLimit || !meters.every(key => count(usage[key])) || !remaining) {
      return result('budget', run, uk ? 'Залишку лімітів для синтезу не вистачає.' : 'Insufficient allowance for synthesis.');
    }
    const sourceDigest = codeSnapshot(cwd, name);
    const confirmation = hash(JSON.stringify([name, binding, previous, sourceDigest, reconciliation ?? null]));
    if (confirm !== confirmation) {
      return { ...result('synthesis-preview', run, uk
        ? 'Перевірте бюджет і окремо підтвердьте запуск синтезу зі збереженими аналізами.'
        : 'Review the budget and separately confirm synthesis using the saved analyses.'),
      confirmation, synthesisBudget: {
        spentUsd: usage.costMicros / 1e6, ...usdCeiling(limits.costMicros, usage.costMicros),
      } };
    }
    const blocked = preflight(map.routes, cwd, context.language);
    if (blocked) return blocked;
    if (codeSnapshot(cwd, name) !== sourceDigest) throw Error('Project changed during synthesis confirmation');
    if (needsReconciliation) {
      const prior = run.synthesisReconciled ?? { attempts: 0, tokens: 0, costMicros: 0, timeMs: 0 };
      run.synthesisReconciled = {
        attempts: prior.attempts + 1, ...account(prior, reconciliation), timeMs: prior.timeMs + reconciliation.timeMs,
      };
      run.byRole.Architect = architect;
      run.usage = usage;
      run.timeMs = timeMs;
      run.phase = 'planning-blocked';
      run.previous = 'Previous synthesis reconciled';
      delete run.reserved;
      delete run.pendingSynthesisUsage;
      save();
    }
    synthesis = { proposals: run.synthesisCheckpoint, sessions: new Set(run.taskBudget.calls.slice(0, 3).map(call => call.fingerprint)) };
    run.phase = 'Architect';
  }

  // After the last allowed repair, or when the check itself failed, the plan can be corrected by hand. Continuing checks
  // it again, locally and for free. A green plan goes on to its independent review under the same ceiling, with no
  // new planning call; a red one stays here. A synthesis that reused an analysis session is never reviewed.
  if (state && automatic && resumeSynthesis === undefined && fixablePlan(run) && !readHold(cwd, name)) {
    let revision;
    // Reverting to another rejected draft is no progress either. Older checkpoints kept only planStall.
    if (run.stopReason === 'stalled') {
      const current = planFingerprint(changeDir);
      if (current === run.planStall || run.rejectedPlans?.includes(current)) return handoff(run, name, tier, commandPrefix);
    }
    if (planningFeedback(checkPlan, cwd, name, journal) === '') {
      try { revision = draft(changeDir); } catch { /* No final verification task yet: the plan stays blocked. */ }
    }
    if (!revision) return handoff(run, name, tier, commandPrefix);
    // Saved together with the review reservation: a refused login check leaves the stop as it was.
    run.revision = revision;
    run.previous = 'Plan corrected by hand passed the planning check';
    delete run.stopReason;
    run.phase = 'review';
  }

  // A budget-only code stop is not final: back at the review, the code guard stops unchanged code again without a
  // call, and changed code is reviewed.
  let publishResumedReview = false;
  if (state && automatic && resumeSynthesis === undefined && isBudgetOnly(run) && run.phase === 'blocked'
      && run.stopReason === 'stalled' && !readHold(cwd, name)) {
    // A verification stall rests after an approved round: as many counted reviews as implementations. Its approval is
    // withdrawn, so changed code needs a fresh review of the same round. The approved review stays charged and is
    // recorded like a review of code that changed (CODE_CHANGED); unchanged code stops here without a call.
    const round = run.byRole.Implementer.attempts;
    const counted = run.byRole.Reviewer.attempts - run.specRounds.length - reviewFailures(run).length + (run.unreviewed?.length ?? 0);
    if (counted === round || run.checkStall?.repeats === STALL_THRESHOLD) {
      const code = codeSnapshot(cwd, name);
      if (run.reviewHistory?.some(entry => entry.code === code)) return handoff(run, name, tier, commandPrefix);
      if (counted === round) (run.reviewFailures ??= []).push(round);
    }
    run.phase = 'Reviewer';
    publishResumedReview = Boolean(run.analysis);
    delete run.stopReason;
    delete run.verifyStall;
    delete run.checkStall;
  }

  if (resumeSynthesis === undefined && !prechecked && ['Architect', 'planning', 'review', 'Implementer', 'Reviewer'].includes(run.phase)) {
    const direct = adapter === join(root, 'scripts/factory-codex-adapter.mjs')
      ? { provider: 'codex' } : { provider: 'adapter', adapter };
    const routes = map?.routes ?? Object.fromEntries(roles.map(role => [role, direct]));
    const needed = run.phase === 'Architect' || run.phase === 'planning' || (automatic && !run.approvedDigest)
      ? routes : Object.fromEntries(Object.entries(routes).filter(([role]) => role !== 'Architect'));
    const blocked = preflight(needed, cwd, context.language);
    if (blocked) return blocked;
  }

  note(() => journal?.start({ ...limits, repairs: isBudgetOnly(run) ? null : retryCounts(run, limits).maxRepairs },
    providers ? 'adapter' : executorLabel(adapter)));
  updateProjection();
  if (run.analysis && !state) {
    const route = map.routes.Architect;
    const batch = analysisAllocation(allowance(limits, run, 'Architect'), limits, run);
    if (!batch) {
      run.phase = 'budget';
      run.previous = 'Insufficient analysis allowance';
      save();
      return handoff(run, name, tier, commandPrefix);
    }
    if (readHold(cwd, name)) return result('held', run, 'Analysis was not launched');
    if (inspect().binding !== binding) throw Error('Binding changed');
    const { share, caps } = batch;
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
    let diagnostic;
    const failures = [];
    // The three analyses run side by side and come back together; each one still ended at its own time.
    const ends = [];
    const replies = analyze(route, requests, { cwd, timeout, onFailure(failure, excerpt) {
      diagnostic ??= { provider: route.provider, role: 'Architect', ...failure };
      failures.push({ ...failure, excerpt });
    }, onEnd(slot, at) { ends[slot - 1] = at; } });
    rows.forEach((row, index) => {
      if (!row) return;
      const charge = phaseCharge(row, replies[index]);
      run.phaseCalls.push(charge);
      if (replies[index]) replies[index].costMicros = charge.costMicros;
    });
    const elapsed = now() - started;
    if (elapsed < 0 || !count(Math.ceil(elapsed))) throw Error('Invalid dispatch time');
    const { items, usage, over, sessions, proposals } = collectAnalysis(replies, caps, pricing, journal, events, ends);
    const atCeiling = isBudgetOnly(run) && count(usage.costMicros) && usage.costMicros >= limits.costMicros;
    if (atCeiling) diagnostic ??= { provider: route.provider, role: 'Architect', reason: 'ANALYSIS_CEILING', exitCode: null };
    for (const failure of failures) logFailure(cwd, name, { role: 'Architect', phase: 'analysis', ...failure });
    for (const item of items) {
      if (item.outcome === 'ok' || failures.some(failure => failure.slot === item.slot)) continue;
      logFailure(cwd, name, { role: 'Architect', phase: 'analysis', slot: item.slot, tokens: item.tokens, costMicros: item.costMicros,
        reason: item.invalidReason ?? (item.outcome !== 'budget' ? 'NO_RESULT'
          : atCeiling ? 'ANALYSIS_CEILING' : item.costMicros === null ? 'UNKNOWN_COST' : 'OVER_SHARE') });
    }
    replies.forEach((reply, i) => recordCall(run, 'Architect', reply, i + 1));
    run.timeMs = Math.ceil(elapsed);
    run.taskBudget.charges.push({ role: 'Architect', ...usage, timeMs: run.timeMs, items });
    run.usage = usage;
    Object.assign(run.byRole.Architect, usage);
    if (automatic && snapshot?.version === 3 && items.every(item => item.outcome === 'ok')
        && meters.every(key => count(usage[key])) && sessions.size === 3) {
      run.synthesisCheckpoint = proposals;
    }
    // Persist the accepted batch and its charge before reserving synthesis.
    save();
    const exhausted = over || run.timeMs >= timeLimit || !allowance(limits, run, 'Architect');
    if (exhausted || proposals.length !== 3 || readHold(cwd, name)) {
      run.phase = exhausted ? 'budget' : 'planning-blocked';
      run.previous = 'Analysis stopped before synthesis';
      delete run.reserved;
      save();
      const output = handoff(run, name, tier, commandPrefix);
      if (diagnostic) output.diagnostic = diagnostic;
      return output;
    }
    synthesis = { proposals, sessions };
    run.phase = 'Architect';
    updateProjection();
  }
  let feedback;
  while (['Architect', 'planning', 'review', 'Implementer', 'Reviewer'].includes(run.phase)
      || (automatic && run.phase === 'verify')) {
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
    if (run.phase === 'verify') {
      const prior = read(intakeFile);
      // An interrupted or already verified run may only reconcile its
      // evidence. Never issue another check while the outcome is unknown.
      const resume = prior.reservation !== undefined || prior.success !== undefined;
      if (!resume) checkProgress(changeDir);
      let checked, checkDiagnostic;
      if (!resume) note(() => journal?.checkOpen('verify', prior.attempts + 1));
      try {
        checked = resume
          ? start(['resume', name], { cwd, nested: true })
          : start(['verify', name], { cwd, approval: run.approval, nested: true, onDiagnostic(block) { checkDiagnostic = block; } });
      } finally {
        if (!resume) note(() => journal?.checkClosed());
      }
      verification = checked;
      if (checked.learningWarning) learning.recordingFailed = true;
      const budgetOnly = isBudgetOnly(run);
      if (checked.phase === 'failed' && checked.confirmedFailure && (budgetOnly || checked.attempts < checked.budget)
          && retryCounts(run, limits).repairs < retryCounts(run, limits).maxRepairs && affordable(run, limits)
          && currentApproval(cwd, name, run, run.plan)) {
        run.previous = 'Full verification failed. Diagnose the failed checks, fix the implementation and rerun tests.';
        // A budget-only task has no verification count. Three failures in a row with the same failing checks are no
        // progress; a failure without a diagnostic leaves the count as it was and never stops the task.
        if (budgetOnly && checkDiagnostic) run.verifyStall = failureStreak(run.verifyStall, checkDiagnostic);
        const stalled = budgetOnly && run.verifyStall?.repeats >= STALL_THRESHOLD;
        if (!stalled) run.repairs++;
        if (run.automation) {
          remember(run, 'verification', run.previous, run.approval.code);
          if (checkDiagnostic) Object.assign(run.reviewHistory.at(-1), {
            diagnostic: checkDiagnostic, binding: bindDiagnostic(cwd, name, run, run.approval.code, checkDiagnostic),
          });
        }
        delete run.approval;
        if (stalled) {
          // No repair and no model call: unchanged code is rejected again by the code guard on a continue.
          run.phase = 'blocked';
          run.stopReason = 'stalled';
          save();
          return result('blocked', run, 'Full verification failed three times in a row with the same failing checks');
        }
        run.phase = 'Implementer';
        save();
        if (state && !prechecked) {
          const blocked = preflight({ Implementer: map.routes.Implementer, Reviewer: map.routes.Reviewer }, cwd, context.language);
          if (blocked) return blocked;
        }
        continue;
      }
      if (readHold(cwd, name)) return result('held', run, 'Verification paused');
      if (checked.phase === 'human-pr') return result('human-pr', run, checked.next);
      return result(checked.phase === 'exhausted' ? 'exhausted' : 'blocked', run, checked.next);
    }
    if (run.phase === 'planning') {
      // Rerun local checks after a hold. A spec rejection carries its own reviewer feedback.
      feedback = run.pendingFeedback ?? planningFeedback(checkPlan, cwd, name, journal);
      delete run.pendingFeedback;
      if (!feedback) {
        run.previous = feedback === '' ? 'Planning check passed after an operator hold' : 'Planning check failed';
        run.phase = feedback === '' ? 'review' : 'planning-blocked';
        if (automatic && run.phase === 'review') run.revision = draft(changeDir);
        save();
        if (automatic && run.phase === 'review') continue;
        break;
      }
      run.phase = 'Architect';
    }
    const spec = automatic && run.phase === 'review' && !run.approvedDigest;
    const role = spec ? 'Reviewer' : run.phase === 'review' ? 'Implementer' : run.phase;
    let code, progress, localEvidence, boundary;
    // One review per plan revision. A reply that could not be accepted earns exactly one more (`specRetry`).
    const reviewedRevision = spec ? run.specRounds.filter(n => n === run.byRole.Architect.attempts).length : 0;
    if (spec && reviewedRevision > (run.specRetry === run.byRole.Architect.attempts ? 1 : 0)) {
      return result('blocked', run, 'Check plan revision');
    }
    if (spec) {
      let current;
      try { current = draft(changeDir); } catch { /* Checked or missing tasks: the local check below reports them. */ }
      if (current !== run.revision) {
        // The plan was edited after its last check, for example by hand during a pause or during the review itself.
        // The edit is checked again, locally and for free: a green plan is the one reviewed, a red one goes back to the
        // Architect while a planning repair is left, and only then does the run stop where the plan can be fixed by hand.
        const recheck = planningFeedback(checkPlan, cwd, name, journal);
        if (recheck === null) return result('blocked', run, 'Check plan revision');
        if (recheck === '' && current) {
          run.revision = current;
          run.previous = 'Plan edited after its check passed the planning check again';
          save();
        } else if (run.planningRepairs < maxPlanningRepairs(run)) {
          run.pendingFeedback = recheck || 'Provide all plan files and open numbered tasks. End with a dedicated [factory-verify] task.';
          run.previous = 'Planning check failed';
          run.phase = 'planning';
          save();
          continue;
        } else {
          run.previous = 'Planning check failed';
          run.phase = 'planning-blocked';
          save();
          break;
        }
      }
    }
    if (automatic && role === 'Reviewer' && !spec) {
      // Includes old cycle checkpoints stopped between Implementer and
      // Reviewer. Validate the approved revision before spending a repair.
      if (!run.plan || !run.approvedDigest || run.plan.digest !== run.approvedDigest
          || !currentPlan(changeDir, run.plan.digest)) {
        return { ...result('blocked', run, 'Inspect changed plan'), reason: 'PLAN_CHANGED' };
      }
      let open;
      try { open = unfinishedTasks(changeDir); }
      catch { return result('blocked', run, 'Check tasks.md and the pending [factory-verify] task'); }
      const counts = retryCounts(run, limits);
      const round = run.byRole.Implementer.attempts;
      if (run.automation || !open.length) code = codeSnapshot(cwd, name);
      // A rejected revision must actually change before another paid review.
      // Snapshot includes tracked and new files. Task progress is compared separately.
      boundary = reviewBoundary(cwd, name, run.baseline);
      const progressId = hash(JSON.stringify([code, open]));
      const rejectedBefore = entry => entry.progressId === progressId || (entry.code === code
        && (entry.kind !== 'review' || (entry.boundary ?? '') === boundary));
      if (run.automation && run.reviewHistory?.some(rejectedBefore)) {
        run.phase = 'blocked';
        run.stopReason = 'stalled';
        save();
        break;
      }
      if (open.length) {
        const exhausted = run.automation ? counts.completions >= counts.maxCompletions : run.repairs >= limits.repairs;
        if (exhausted || !affordable(run, limits)) {
          run.phase = 'blocked';
          if (!exhausted) run.stopReason = 'reserve';
          run.incomplete = open;
          save();
          break;
        }
        if (run.automation) {
          remember(run, 'incomplete', run.previous);
          run.reviewHistory.at(-1).progressId = progressId;
        }
        (run.unreviewed ??= []).push(round);
        run.repairs++;
        run.phase = 'Implementer';
        save();
        continue;
      }
      progress = checkProgress(changeDir).text;
      // The reviewer is asked again about the same code: the passing evidence for exactly this code still holds.
      const lastCheck = run.checkHistory?.at(-1);
      const sameCode = run.reviewFailures?.at(-1) === round && lastCheck?.round === round && lastCheck.code === code
        && !lastCheck.failed && !lastCheck.uncertain && Array.isArray(lastCheck.results);
      if (sameCode && run.automation?.checks.length) localEvidence = evidenceNote(lastCheck.results);
      if (run.automation?.checks.length && !sameCode) {
        if (inspect().binding !== binding) throw Error('Binding changed');
        const options = readVerifierConfig(cwd).options;
        let evidence;
        note(() => journal?.checkOpen('project-check', round));
        try {
          evidence = projectChecks(cwd, run.automation, options?.timeoutMs ?? 120000, () => readHold(cwd, name));
        } finally {
          note(() => journal?.checkClosed());
        }
        if (evidence.held) return result('held', run, 'Project checks paused');
        (run.checkHistory ??= []).push({ round, code, attempt: run.checkHistory.length + 1, ...evidence });
        if (evidence.uncertain || progress !== checkProgress(changeDir).text || code !== codeSnapshot(cwd, name)) {
          run.phase = 'blocked';
          run.stopReason = 'unstable';
          save();
          break;
        }
        localEvidence = evidenceNote(evidence.results);
        if (evidence.failed) {
          run.previous = 'Project check failed.';
          remember(run, 'checks', run.previous, code);
          const diagnostic = evidence.results.at(-1);
          run.reviewHistory.at(-1).binding = bindDiagnostic(cwd, name, run, code, diagnostic);
          if (isBudgetOnly(run)) {
            run.checkStall = failureStreak(run.checkStall, diagnostic);
            if (run.checkStall.repeats >= STALL_THRESHOLD) {
              // Keep this round open for a hand edit, a fresh check and its first review.
              run.phase = 'blocked';
              run.stopReason = 'stalled';
              save();
              break;
            }
          }
          if (counts.repairs >= counts.maxRepairs || !affordable(run, limits)) {
            run.phase = 'blocked';
            run.stopReason = counts.repairs >= counts.maxRepairs ? 'checks' : 'reserve';
            save();
            break;
          }
          (run.unreviewed ??= []).push(round);
          (run.failedChecks ??= []).push(round);
          run.repairs++;
          run.phase = 'Implementer';
          save();
          continue;
        }
        delete run.checkStall;
      }
    }
    const remaining = allowance(limits, run, role);
    if (run.automation && remaining) {
      const counts = retryCounts(run, limits);
      remaining.repairs = counts.maxRepairs - counts.repairs;
    }
    // A budget-only task pauses here, before any call is reserved: a raise or an estimate continues the same step.
    const resumeAt = role === 'Architect' && feedback ? 'planning' : run.phase;
    if (isBudgetOnly(run) && pauseFor({ ...run, phase: 'budget', budgetResume: resumeAt }, limits)) {
      run.budgetResume = resumeAt;
      if (resumeAt === 'planning') run.pendingFeedback = feedback;
      run.phase = 'budget';
      run.previous ??= 'Budget stop';
      save();
      break;
    }
    if (!remaining || (budget && (run.timeMs === null || run.timeMs >= timeLimit))) {
      if (budget && role !== 'Architect' && count(limits.tokens) && count(run.usage.tokens)
          && count(run.timeMs) && run.timeMs < timeLimit) run.budgetResume = run.phase;
      run.phase = 'budget';
      run.previous ??= 'Budget stop';
      save();
      break;
    }
    if (!spec && role !== 'Architect') {
      // The reviewed start for in-depth planning reads the durable phase. Publish the transition only
      // after the plan, rejected-code guard, project checks and allowance have all accepted the edit.
      if (publishResumedReview && role === 'Reviewer') {
        save();
        publishResumedReview = false;
      }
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
    if (readHold(cwd, name) && !synthesis) {
      if (feedback) {
        run.pendingFeedback = feedback;
        run.phase = 'planning';
        save();
      }
      return result('held', run, 'Lift the operator hold with ' + commandPrefix + 'resume ' + name);
    }
    const priorReviews = run.specRounds?.length ?? 0;
    // A synthesis reads only the three analyses. After a pause `run.previous` names that stop, and the prompt refuses it.
    const prior = synthesis ? null : boundary || localEvidence
      ? [boundary, localEvidence, run.previous].filter(Boolean).join('\n').slice(0, 4096)
      : feedback || run.previous;
    const block = automatic && role === 'Implementer' ? currentDiagnostic(cwd, name, run) : undefined;
    const previousContext = automatic ? handoffContext(changeDir, run, role, prior, spec, block) : prior;
    const attempt = role === 'Reviewer' && automatic
      ? spec ? priorReviews + 1 : run.byRole.Reviewer.attempts - priorReviews + 1
      : run.byRole?.[role]?.attempts + 1;
    const selected = phaseRow(retryPlan(run), role, attempt, undefined, spec);
    if (spec) run.specRounds.push(run.byRole.Architect.attempts);
    // Only a durable, validated reply can clear this reservation.
    if (role === 'Architect' && feedback) run.planningRepairs++;
    // Save every rejected input before dispatch, including plans that failed local validation.
    const planGuard = role === 'Architect' && Boolean(feedback) && isBudgetOnly(run);
    if (planGuard) (run.rejectedPlans ??= []).push(planFingerprint(changeDir));
    run.phase = 'uncertain';
    run.reserved = role;
    const row = run.byRole?.[role];
    if (row && !count(++row.attempts)) throw Error('Attempt overflow');
    save();
    const route = map?.routes[role];
    note(() => journal?.callOpen(role, run.phase, route?.provider, { attempt, spec, repair: Boolean(feedback) }));
    let recorded = false;
    const started = budget && now();
    try {
      const request = {
        language: context.language, name, identity, tier, role, changeDir: join(cwd, 'openspec/changes', name),
        previous: previousContext, remaining,
        ...(automatic && role === 'Architect' && { operation: 'plan' }),
        ...(automatic && role === 'Implementer' && { operation: 'implement' }),
        ...(spec && { operation: 'spec-review' }),
        ...(synthesis && { proposals: synthesis.proposals }),
        ...codexArgs(selected),
        ...(context.codexPricing?.roles.includes(role) && { codexModel: context.codexPricing.model }),
      };
      // The provider sees the current allocation. Only the confirmed ceiling is a hard stop.
      if (limits.initialCostMicros) {
        const spent = run.usage.costMicros;
        request.remaining = { ...remaining, costMicros: Math.min(remaining.costMicros, allocation(limits, spent) - spent) };
      }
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
      if (synthesis) delete run.synthesisCheckpoint;
      synthesis = undefined;
      const overflow = new Set();
      run.usage = account(run.usage, reply, overflow);
      if (row) Object.assign(row, account(row, reply, overflow));
      // Without a ceiling the spend is announced at $25, $50 and $100, saved with the charge that reached it.
      const notices = isBudgetOnly(run) && isUnlimited(limits) ? dueNotices(run.usage.costMicros, run.spendNotices) : [];
      if (notices.length) run.spendNotices = [...(run.spendNotices ?? []), ...notices];
      save();
      for (const usd of notices) note(() => journal?.spendNotice(usd));
      note(() => journal?.callClosed({
        total: reply.tokens, in: reply.inputTokens ?? null, out: reply.outputTokens ?? null, cached: reply.cacheReadTokens,
      }));
      recorded = true;
      // The latest implementation and the review that accepts it say what they could not check; older rounds are history.
      if (!spec && !reply.usageOnly && (role === 'Implementer' || (role === 'Reviewer' && automatic))) {
        run.untestedBy = recordUntested(run.untestedBy, role, parseUntested(reply.summary), reply.verdict === 'APPROVE');
      }
      if (role === 'Architect') {
        feedback = reused ? null : planningFeedback(checkPlan, cwd, name, journal);
        if (automatic && feedback === '') {
          try { run.revision = draft(changeDir); }
          catch { feedback = 'Provide all plan files and open numbered tasks. End with a dedicated [factory-verify] task.'; }
        }
      }
      const changesRequested = role === 'Reviewer' && reply.verdict === 'REQUEST CHANGES';
      const tokenStop = remaining.tokens !== undefined && (reply.tokens === null || reply.tokens > remaining.tokens);
      // A budget-only task uses a reply that overran the ceiling or has no cost, and its next admission pauses. Only a
      // Codex phase schedule, whose sums must match, keeps the terminal stop for a reply with no cost.
      const usdStop = isBudgetOnly(run) ? Boolean(run.phasePlan) && reply.costMicros === null
        : (limits.initialCostMicros && role === 'Architect' && run.usage.costMicros === limits.costMicros)
          || (remaining.costMicros !== undefined && (reply.costMicros === null || reply.costMicros > remaining.costMicros));
      const timeOrCostStop = (budget && (run.timeMs === null || run.timeMs > timeLimit)) || usdStop;
      // In the automatic cycle an exhausted repair allowance is a review
      // blocker. Keep the independent findings in the private checkpoint.
      const otherStop = timeOrCostStop || (budget && !automatic && changesRequested && !remaining.repairs);
      let staleReview = false;
      let codeChanged = false;
      if (code) {
        try {
          const planHolds = progress === checkProgress(changeDir).text && currentPlan(changeDir, run.plan.digest);
          codeChanged = planHolds && code !== codeSnapshot(cwd, name);
          staleReview = !planHolds || codeChanged;
        } catch { staleReview = true; }
      }
      // A code review reply that names no verdict is no review. It must never stop a second review of the same code.
      const noVerdict = providers && !spec && role === 'Reviewer' && !['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict);
      if (automatic && role === 'Reviewer' && !reply.usageOnly && !noVerdict && text(reply.summary, 4096)) {
        remember(run, spec ? 'spec-review' : 'review', reply.summary, code);
        run.reviewHistory.at(-1).verdict = reply.verdict;
        if (boundary) run.reviewHistory.at(-1).boundary = boundary;
      }
      let specRejected;
      let codeRejected;
      // Automatic budget-only runs already have priced spec-re-review and re-review rows.
      // Older Codex schedules have fixed call counts and cannot accept extra attempts.
      const failedReviews = run.reviewFailures ?? [];
      const codeRetryable = automatic && providers && !spec && role === 'Reviewer'
        && (isBudgetOnly(run) || (!run.phasePlan && failedReviews.length < MAX_REVIEW_FAILURES
          && failedReviews.filter(n => n === run.byRole.Implementer.attempts).length < 3));
      if (tokenStop || otherStop) {
        // A review stopped at the budget boundary has no accepted approval.
        const usable = !(automatic && role === 'Reviewer') && !reply.usageOnly && !overflow.size && (role !== 'Reviewer' || ['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict));
        const resume = budget && usable && tokenStop && !otherStop && count(run.usage.tokens)
          ? role === 'Architect' ? (feedback === '' ? 'review' : null) : advance(run, role, reply, limits) : null;
        if (resume && resume !== 'blocked') run.budgetResume = resume;
        run.phase = 'budget';
        run.previous = run.budgetResume ? reply.summary : 'Budget stop';
      } else if (codeChanged && codeRetryable) {
        // The code changed while it was reviewed, for example by a fix made by hand. That review is about other code:
        // it stays charged as a failed review and the current code is checked and reviewed once more.
        codeRejected = { reason: 'CODE_CHANGED' };
      } else if (staleReview) {
        run.phase = 'blocked';
        run.previous = 'Code or plan changed during review';
      } else if (providers && reply.usageOnly && !spec) {
        const invalid = Object.assign(Error('Invalid reviewer response'), { diagnostic: { reason: reply.invalidReason ?? 'INVALID_RESPONSE', exitCode: 0 } });
        // The reviewer's own words go to the private failure log only: not enumerable, so they are never printed.
        if (reply.excerpt) Object.defineProperty(invalid, 'excerpt', { value: reply.excerpt, enumerable: false });
        if (!codeRetryable) throw invalid;
        codeRejected = { reason: invalid.diagnostic.reason };
      } else if (overflow.size) {
        return handoff(run, name, tier, commandPrefix);
      } else if (spec && (reply.usageOnly || !['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict))) {
        // The call is charged and on record, but its reply is no review. Keep the reason and decide below.
        specRejected = { reason: reply.usageOnly ? reply.invalidReason ?? 'INVALID_RESPONSE' : 'INVALID_VERDICT', retry: true };
      } else if (providers && role === 'Reviewer' && !['APPROVE', 'REQUEST CHANGES'].includes(reply.verdict)) {
        if (!codeRetryable) throw Object.assign(Error('Invalid reviewer verdict'), { diagnostic: { reason: 'INVALID_VERDICT', exitCode: 0 } });
        codeRejected = { reason: 'INVALID_VERDICT' };
      } else if (automatic && role === 'Reviewer' && run.taskBudget.calls.slice(0, -1)
          .some(call => call.fingerprint === reply.agent)) {
        run.phase = spec ? 'planning-blocked' : 'blocked';
        run.previous = 'Independent review session required';
      } else if (spec) {
        let digest;
        try {
          digest = recordReview(cwd, name, changeDir, run.revision, reply, run.findings);
        } catch (error) {
          // The call is charged. Whatever went wrong while recording it, never leave it reserved.
          const known = typeof error?.reason === 'string';
          specRejected = { reason: known ? error.reason : 'REVIEW_RECORD_FAILED', retry: known && error.retry !== false,
            ...(known && typeof error.detail === 'string' && { detail: error.detail }) };
        }
        if (!specRejected) {
          run.previous = reply.summary;
          if (digest) {
            run.approvedDigest = digest;
            run.phase = 'review';
          } else if (run.planningRepairs < maxPlanningRepairs(run)) {
            run.findings = reply.summary;
            run.pendingFeedback = reply.summary;
            run.phase = 'planning';
          } else run.phase = 'planning-blocked';
        }
      } else if (role === 'Architect') {
        run.previous = feedback === '' ? reply.summary : 'Planning check failed';
        const revised = planGuard && planFingerprint(changeDir);
        if (planGuard && run.rejectedPlans.includes(revised)) {
          run.planStall = revised;
          run.phase = 'planning-blocked';
          run.stopReason = 'stalled';
        } else if (feedback && run.planningRepairs < maxPlanningRepairs(run)) {
          // Keep the durable reservation until the next launch or budget stop.
          delete run.reserved;
          run.phase = 'Architect';
          updateProjection();
          continue;
        } else run.phase = feedback === '' ? 'review' : 'planning-blocked';
      } else {
        run.previous = reply.summary;
        run.phase = advance(run, role, reply, limits);
        if (automatic && changesRequested && run.phase === 'blocked') run.reviewRejected = true;
        if (automatic && run.phase === 'verify') {
          run.approval = { plan: run.plan.digest, code, fingerprint: reply.agent, attempt: row.attempts, basis: APPROVAL_BASIS };
        }
      }
      if (specRejected) {
        // The reviewer was paid and answered, but nothing can be recorded from the answer. Never leave the call
        // reserved: keep the reason and the (bounded) answer, ask once more, then stop with the reason shown.
        // A revised plan starts a new pair of reviews. Older capped runs retain
        // their single retry for the task, without a Codex phase schedule.
        const retry = specRejected.retry && (isBudgetOnly(run) ? reviewedRevision === 0
          : !run.phasePlan && run.specRetry === undefined);
        (run.specFailures ??= []).push({ attempt: run.specRounds.length, reason: specRejected.reason,
          ...(text(reply.summary, 4096) && { summary: reply.summary }) });
        if (retry) {
          run.specRetry = run.byRole.Architect.attempts;
          run.phase = 'review';
          run.previous = 'Spec review reply was not accepted (' + specRejected.reason + '). Asking once more.';
        } else {
          run.phase = 'planning-blocked';
          run.previous = 'Spec review reply could not be accepted (' + specRejected.reason + ')';
        }
        delete run.reserved;
        save();
        logFailure(cwd, name, { role: 'Reviewer', phase: 'spec-review', attempt: run.specRounds.length, reason: specRejected.reason,
          retry, tokens: reply.tokens, costMicros: reply.costMicros, excerpt: reply.excerpt ?? reply.summary,
          note: specRejected.detail });
        if (retry) continue;
        const stopped = handoff(run, name, tier, commandPrefix);
        stopped.diagnostic = { provider: route.provider, role, reason: specRejected.reason, exitCode: 0 };
        return stopped;
      }
      if (codeRejected) {
        // The reviewer was paid and answered, but the answer is no verdict. The call stays on record as a failed
        // review, not as a review round. Keep the reason and the (bounded) answer, ask once more for this round,
        // then stop with the reason shown. The checkpoint rests at the review and never keeps the call reserved.
        const round = run.byRole.Implementer.attempts;
        (run.reviewFailures ??= []).push(round);
        // One automatic extra ask for the first unusable reply of a code revision (one implementation round).
        const retry = run.reviewFailures.filter(n => n === round).length === 1
          && (isBudgetOnly(run) || run.reviewFailures.length < MAX_REVIEW_FAILURES);
        run.phase = 'Reviewer';
        delete run.reserved;
        save();
        logFailure(cwd, name, { role: 'Reviewer', phase: 'review', attempt: row.attempts - priorReviews, reason: codeRejected.reason,
          retry, tokens: reply.tokens, costMicros: reply.costMicros, excerpt: reply.excerpt ?? reply.summary });
        if (retry) continue;
        const stopped = result('blocked', run, codeRejected.reason === 'CODE_CHANGED' ? 'The code changed during its review again (CODE_CHANGED)'
          : 'The review reply could not be accepted (' + codeRejected.reason + ')');
        stopped.diagnostic = { provider: route.provider, role, reason: codeRejected.reason, exitCode: 0 };
        return stopped;
      }
      // A final independent finding still counts when only the repair allowance ran out. It is held in the checkpoint as
      // a candidate, saved with the reply: at most five, distinct, the first ones win. Only the person's answer records it.
      if (!spec && !staleReview && changesRequested && !reply.usageOnly && !reviewEvidence.usageOnly && !overflow.size && !tokenStop && !timeOrCostStop
          && text(reply.summary, 4096) && text(reply.agent, 128) && text(run.implementer, 128)
          && reply.agent.trim() !== run.implementer.trim()) {
        const held = [...(run.learningCandidates ?? [])];
        for (const item of note(() => findingCandidates(name, reply.summary)) ?? []) {
          if (held.length < MAX_CANDIDATES && !held.some(other => other.ref === item.ref)) held.push(item);
        }
        if (held.length) run.learningCandidates = held;
      }
      delete run.reserved;
      save();
    } catch (error) {
      logFailure(cwd, name, { role, phase: spec ? 'spec-review' : run.phase, attempt: run.byRole?.[role]?.attempts,
        reason: failureReason(error), exitCode: error.diagnostic?.exitCode, deniedTools: error.diagnostic?.deniedTools,
        excerpt: error.excerpt ?? safeMessage(error) });
      if (!recorded) note(() => journal?.callUnknown());
      if (synthesis && run.synthesisCheckpoint && error.synthesisUsage) {
        const measurement = { ...error.synthesisUsage, timeMs: Math.ceil(now() - started) };
        if (synthesisMeasurement(measurement)) {
          run.pendingSynthesisUsage = measurement;
          save();
        }
      }
      const saved = loadRun(read(file), context);
      projection.update = finished => updateProjection(finished, saved);
      if (providers && saved.phase === 'uncertain') {
        const reason = error.code === 'PROVIDER_LAUNCH' ? 'launch failed' : 'response could not be accepted';
        const output = result('uncertain', saved, role + ' provider ' + reason + '. Inspect the role and OpenSpec files manually without replay.');
        if (error.diagnostic) output.diagnostic = { provider: route.provider, role, ...error.diagnostic };
        return output;
      }
      const stopped = handoff(saved, name, tier, commandPrefix);
      if (error.diagnostic) stopped.diagnostic = { provider: executorLabel(adapter), role, ...error.diagnostic };
      return stopped;
    }
    if (!automatic && run.phase === 'review') break;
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
  const projection = {};
  let output;
  try {
    output = conduct(argv, { ...options, journal, learning, projection });
    projection.update?.(['human-pr', 'exhausted', 'blocked', 'planning-blocked'].includes(output.phase));
    if (projection.value) output.codexProjection = projection.value;
  } catch (error) {
    learning.invalidStart = true;
    if (error instanceof PhaseUnavailable || error === designChanged) output = result('blocked', null, error.message);
    else if (options.providers) {
      const binding = ['Binding changed', 'Provider executable changed', 'Project checks changed'].includes(error?.message);
      const plan = ['Plan changed', 'Inspect changed plan'].includes(error?.message);
      const reason = binding ? 'BINDING_CHANGED' : plan ? 'PLAN_CHANGED' : 'CHECKPOINT_REFUSED';
      if (known) logFailure(cwd, name, { phase: 'continue', reason });
      output = result('blocked', null, invalid);
      if (binding || plan) output.reason = reason;
    } else throw error;
  } finally {
    if (output) note(() => journal.finish(output.phase));
    end();
  }
  const agentsNext = output.phase === 'blocked' ? output.next : undefined;
  const response = { ...output, operator: operatorFor(cwd, name, { prefix, agentsNext, providers: options.providers, reason: output.reason }) };
  // The nested verifier still sees the live command. Use the final localized
  // handoff only after the outer command has released its running record.
  if (response.phase === 'human-pr' || response.reason === 'BINDING_CHANGED' || response.reason === 'PLAN_CHANGED') {
    response.next = response.operator.operatorAction;
  }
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
