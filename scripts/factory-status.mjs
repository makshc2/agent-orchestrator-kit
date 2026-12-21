import { isBudgetOnly, retryCounts, STALL_THRESHOLD } from './factory-retries.mjs';
import { ceilingReport, isUnlimited } from './factory-ceiling.mjs';
import { checkProgress, currentApproval } from './factory-cycle.mjs';
import { hasActiveChange, quickReady } from './factory.mjs';
import { statusMessages } from './factory-status-messages.mjs';
import { storedLanguage } from './factory-language.mjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { codexPricingFor } from '../bin/openai-cost-estimate.js';
import {
  advisoryBudget, analysisConsent, analysisReport, checkBudget, normalizeLimits, unacceptedSpecReview, validateAnalysis, validateCharges,
} from './factory-task-budget.mjs';
import { codexEstimate, quickEstimate, spending } from './factory-usd.mjs';
import { readFailures } from './factory-failure-log.mjs';
import { finalUntested } from './factory-untested.mjs';

export const INSTALLED_PREFIX = 'npx agent-orchestrator-kit factory ';
export const SCRIPT_PREFIX = 'node scripts/factory-workflow.mjs ';
export const HOLD_KINDS = ['pause', 'stop'];
export const AGENT_ROLES = ['Architect', 'Implementer', 'Reviewer'];

const record = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

// Read-only: why Factory may not save its private state in this project, or null. Checked before the user confirms
// a task and again, with the .gitignore merge, right before the first write.
export function factoryStoreIssue(cwd) {
  for (const path of ['.agents', '.agents/factory', '.agents/factory/workflows', '.gitignore']) {
    if (lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isSymbolicLink()) return 'STATE_LINKED';
  }
  let tracked;
  try {
    tracked = execFileSync('git', ['ls-files', '--', '.agents/factory/'], { cwd, encoding: 'utf8', stdio: 'pipe' });
  } catch { return 'NO_GIT'; }
  return tracked ? 'STATE_TRACKED' : null;
}

export function validName(name) {
  return typeof name === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name) && name.length <= 100 && name !== 'archive';
}

// Every action names a literal command, so the direct scripts and the installed CLI each get their own spelling.
function commands(name, prefix, tier, providers) {
  const script = prefix === SCRIPT_PREFIX;
  const kit = script ? 'node bin/agent-orchestrator.js ' : 'npx agent-orchestrator-kit ';
  return {
    name, cmd: action => prefix + action + ' ' + name,
    verify: prefix + 'verify ' + name + (tier === 'Strict' ? ' --reviewed' : ''),
    report: kit + 'factory report ' + name,
    status: kit + 'factory status ' + name,
    watch: kit + 'factory watch ' + name,
    gate: kit + 'gate-check --review ' + name,
    providers,
    run: providers ? INSTALLED_PREFIX + 'run ' + name + ' --providers PROVIDERS.json --limits LIMITS.json'
      : script ? 'node scripts/factory-agents.mjs run ' + name + ' ADAPTER.mjs LIMITS.json'
      : prefix + 'run ' + name + ' --adapter ADAPTER.mjs --limits LIMITS.json',
  };
}

const fill = (message, ...args) => message.replace(/\{(\d+)\}/g, (_, i) => args[i]);
const INSPECT = {
  'tasks-missing': c => c.m.restore + 'openspec/changes/' + c.name + '/tasks.md' + c.m.then + c.cmd('resume'),
  'plan-changed': c => c.m.fixPlan + c.m.then + c.cmd('start'),
  interrupted: c => c.m.inspect + c.report + c.m.then + c.verify,
  'no-pending-task': c => c.m.unchecked + 'openspec/changes/' + c.name + '/tasks.md' + c.m.then + c.verify,
};
const terminal = (c, why, manual) => (c.english ? 'Terminal for the role run: ' + why + ', so Factory run launches nothing more for '
  : why + c.m.end) + c.name + c.m.continue + manual;
const rerun = c => c.run + (c.providers ? c.m.providers : c.m.adapter);
const money = value => typeof value === 'number' ? '$' + value.toFixed(2) : value === 'unlimited' ? value : '?';
// The pause of a budget-only task: what was spent and what the next round needs. The user decides; nothing runs before.
function pauseText(c, pause) {
  if (pause.reason === 'unknown-cost') return fill(c.m.pauseUnknown, c.run + ' --unmeasured-cost USD');
  const key = pause.roundUsd === null ? 'pauseNoBasis' : pause.reason === 'forecast' ? 'pauseForecast' : 'pauseCeiling';
  return fill(c.m[key], ...['spentUsd', 'ceilingUsd', 'remainingUsd', 'roundUsd', 'needUsd', 'suggestedUsd', 'raiseUsd']
    .map(field => money(pause[field])), c.run + ' --raise-ceiling USD');
}

// Each row holds the finished message key and the action for this phase.
export const WORKFLOW_PHASES = {
  quick: ['intake', c => '/opsx:quick ' + c.name + c.m.then + c.cmd('resume')],
  proposal: ['intake', c => '/opsx:propose ' + c.name + c.m.then + '/opsx:review ' + c.name + c.m.then + c.cmd('start')],
  apply: ['approved', c => '/opsx:apply ' + c.name + c.m.last + c.m.then + c.verify],
  retry: ['retry', c => c.m.evidence + c.report + c.m.then + c.verify],
  verifying: ['apply', c => c.cmd('resume') + c.m.recover],
  verified: ['passed', c => c.m.complete + c.m.then + c.cmd('resume')],
  'human-pr': ['all', c => c.m.pr + c.name],
  inspect: [null, (c, x) => Object.hasOwn(INSPECT, x.reason ?? '') ? INSPECT[x.reason](c) : c.cmd('resume') + c.m.reason],
  exhausted: ['spent', (c, x) => c.m.exhausted + (x.reason === 'interrupted-exhausted' ? c.m.interrupted : '')
    + c.m.end + c.name + '. ' + (c.english ? 'Review evidence with ' : c.m.evidence) + c.report + c.m.new],
  failed: ['failed', c => c.m.evidence + c.report + c.m.then + c.cmd('resume')],
};
export const AGENT_PHASES = {
  uncertain: [null, (c, x) => terminal(c, (c.english ? 'the reserved ' + x.role + ' call has '
    + (c.providers ? 'no accepted result' : 'no recorded result') : x.role + ' ' + (c.providers ? c.m.absent : c.m.lost))
    + c.m.never, x.manual)],
  planning: ['planning', rerun],
  review: ['review', c => '/opsx:review ' + c.name + c.m.then + rerun(c)],
  Implementer: ['changes', rerun],
  Reviewer: ['Implementer', rerun],
  budget: ['budget', (c, x) => x.pause ? pauseText(c, x.pause) : x.recoverable
    ? c.m.raise + c.run + ' --raise-tokens TOTAL' + c.m.manual + x.manual
    : terminal(c, x.unknownCost ?? c.m.limit, x.manual)],
  blocked: ['blocked', (c, x) => terminal(c, c.m.reviewFailed, x.manual)],
  'planning-blocked': ['planFailed', (c, x) => terminal(c, c.m.gate + c.gate + ')', x.manual)],
  verify: ['Reviewer (APPROVE)', c => c.verify],
};
const RESUMABLE = ['planning', 'review', 'Implementer', 'Reviewer'];

// An automatic planning stop that a corrected plan can lift: the local check failed, not the reviewer, and the plan
// was not written by a synthesis that reused an analysis session.
export function fixablePlan(run) {
  return run?.phase === 'planning-blocked' && (run.previous === 'Planning check failed' || run.stopReason === 'stalled')
    && Array.isArray(run.specRounds) && run.taskBudget?.charges?.at?.(-1)?.outcome !== 'invalid';
}

function catalog(workflow) {
  const code = workflow?.triage?.language;
  return typeof code === 'string' && Object.hasOwn(statusMessages, code) ? statusMessages[code] : statusMessages.en;
}

// Pure: maps saved state to what the operator must know. It never reads or writes anything.
export function operatorStatus({
  name, prefix = INSTALLED_PREFIX, workflow = null, agents = null, hold = null, call = 'unknown', open = false, pid = null, reason, agentsNext,
  refused, obstacle = null, providers = false, activeChange = true,
} = {}) {
  const c = commands(name, prefix, record(workflow) ? workflow.tier : undefined, agents ? agents.providers === true : providers);
  const m = catalog(workflow);
  c.m = m;
  c.english = m === statusMessages.en;
  if (workflow?.prompt) c.run = INSTALLED_PREFIX + 'prompt --continue ' + name;
  const unknown = operatorAction => ({ running: 'unknown', phase: 'unknown', finished: null, operatorAction, required: true });
  // No command can get past such a path, so the manual step comes before anything else.
  if (typeof obstacle === 'string' && obstacle) {
    if (!c.english) return unknown(m.remove + obstacle + m.then + c.status);
    return unknown('Remove ' + obstacle + ' by hand: Factory never follows or replaces it. Then ' + c.status + ' names the next step');
  }
  if ((workflow !== null && !record(workflow)) || (agents !== null && !record(agents)) || (!workflow && agents)) {
    if (!c.english) return unknown(m.invalid + name + ' (.agents/factory/)');
    return unknown('Inspect unreadable Factory state for ' + name + ' under .agents/factory/');
  }
  if (!workflow) {
    return { running: false, phase: 'none', finished: 'nothing yet', operatorAction: c.cmd('intake') + ' FILE.json', required: true };
  }
  // A budget-only task stopped by three identical failed verifications rests at the agents' stop, not at the failed check.
  const verifyStalled = workflow.phase === 'failed' && agents?.phase === 'blocked' && agents.stopReason === 'stalled'
    && agents.automation?.budgetOnly === true;
  const useAgents = Boolean(agents) && (['proposal', 'apply'].includes(workflow.phase) || verifyStalled);
  const key = useAgents ? agents.phase : workflow.phase;
  const table = useAgents ? AGENT_PHASES : WORKFLOW_PHASES;
  if (typeof key !== 'string' || !Object.hasOwn(table, key)) {
    if (!c.english) return unknown(m.invalid + name + ' (.agents/factory/)');
    return unknown('Inspect unknown Factory phase for ' + name + ' under .agents/factory/');
  }
  const role = useAgents && AGENT_ROLES.includes(agents.reserved) ? agents.reserved : 'role';
  const reviewedStart = useAgents && key === 'review' && workflow.phase === 'apply';
  const by = WORKFLOW_PHASES[workflow.phase][1](c, {});
  const finishKey = reviewedStart ? WORKFLOW_PHASES.apply[0] : table[key][0];
  const finished = m[finishKey] ?? finishKey;
  const budgetOnly = agents?.automation?.budgetOnly === true;
  const recoverable = useAgents && (['review', 'Implementer', 'Reviewer', 'verify'].includes(agents.budgetResume)
    || (budgetOnly && agents.budgetResume === 'planning'));
  let pause = null;
  if (useAgents && key === 'budget' && budgetOnly && recoverable) {
    try { pause = ceilingReport(agents, agents.taskBudget.effectiveLimits); } catch { /* An unreadable budget shows the plain stop. */ }
  }
  // An unknown cost that no estimate can resolve keeps a terminal stop, and the stop says why.
  const unknownCost = useAgents && key === 'budget' && budgetOnly && !recoverable && agents.usage?.costMicros === null
    ? agents.phasePlan ? ['the cost of the last call is unknown and a Codex phase schedule cannot take an estimate',
      'Вартість останнього виклику невідома, а розклад фаз Codex не приймає оцінки']
      : agents.analysis && agents.byRole?.Architect?.attempts === 1
        ? ['the cost of an analysis is unknown and the Strict analysis stage cannot take an estimate',
          'Вартість аналізу невідома, а етап аналізу Strict не приймає оцінки'] : null : null;
  const automatic = workflow.prompt?.cycle === 1;
  // A charged spec review without an accepted reply can be asked once more with the same command.
  const continuation = automatic && ((useAgents && ['review', 'verify'].includes(key)) || key === 'verified'
    || (useAgents && unacceptedSpecReview(agents)));
  const fixable = automatic && useAgents && fixablePlan(agents);
  const incomplete = automatic && useAgents && key === 'blocked' && Array.isArray(agents.incomplete)
    && agents.incomplete.length && agents.incomplete.every(id => typeof id === 'string' && /^\d+\.\d+$/.test(id));
  const rejected = automatic && useAgents && key === 'blocked' && agents.reviewRejected === true;
  // Older automatic releases discarded the final review at this boundary.
  // Do not suggest direct verify, which requires a saved approval.
  const priorStop = automatic && useAgents && key === 'budget' && !recoverable && workflow.phase === 'apply'
    && agents.previous === 'Budget stop' && agents.taskBudget?.calls?.at?.(-1)?.role === 'Reviewer'
    && Number.isSafeInteger(agents.repairs) && agents.repairs === workflow.prompt.limits?.repairs
    && Number.isSafeInteger(agents.usage?.costMicros) && agents.usage.costMicros < workflow.prompt.limits.costMicros;
  const stop = automatic && useAgents && key === 'blocked' && ({
    stalled: ['No progress. Inspect the last implementation and review.', 'Немає прогресу. Перевірте останню реалізацію та рев’ю.'],
    reserve: ['Insufficient funds for another fix and review.', 'Не вистачає коштів на виправлення та рев’ю.'],
    checks: ['Project checks failed. Inspect the private checkpoint.', 'Перевірки проєкту не пройшли. Перегляньте локальний звіт.'],
    unstable: ['Project check evidence is uncertain. Inspect before retrying.', 'Результат перевірки непевний. Перевірте його перед продовженням.'],
  })[agents.stopReason];
  const stalledCode = stop && agents.stopReason === 'stalled' && agents.automation?.budgetOnly === true;
  const stallMessage = agents?.checkStall?.repeats === STALL_THRESHOLD ? m.checkStalled
    : agents?.verifyStall?.repeats === STALL_THRESHOLD ? m.verifyStalled : m.codeStalled;
  const row = stalledCode ? fill(stallMessage, c.run) : Array.isArray(stop) ? stop[m === statusMessages.uk ? 1 : 0] : priorStop ? (m === statusMessages.uk
    ? 'Спроби виправлення вичерпано. Зауваження рев’юера не збережено. Потрібне незалежне рев’ю коду.'
    : 'Repair allowance exhausted. No review feedback was retained. Independent code review required.')
    : rejected ? (m === statusMessages.uk
    ? 'Рев’юер запросив зміни. Спроби виправлення вичерпано. Зауваження в полі previous файла '
    : 'Reviewer requested changes. Repair allowance exhausted. Inspect previous in ')
    + '.agents/factory/agents/' + name + '.json'
    : incomplete ? (m === statusMessages.uk ? 'Виправлення вичерпано. Відкриті пункти ' : 'Repair allowance exhausted. Open tasks ')
    + agents.incomplete.join(', ') : fixable ? fill(agents.stopReason === 'stalled' ? m.planStalled : m.planFix, c.gate, c.run) : continuation ? rerun(c) : reviewedStart ? rerun(c) + m.manual + by : table[key][1](c, { reason, role, manual: by, recoverable, pause,
      unknownCost: unknownCost?.[m === statusMessages.uk ? 1 : 0] });
  const reviewingPlan = automatic && role === 'Reviewer' && agents?.byRole?.Implementer?.attempts === 0;
  const phase = reviewingPlan ? 'agents:Spec Reviewer' : useAgents ? 'agents:' + (key === 'uncertain' && role !== 'role' ? role : key) : key;
  const inFlight = key === (useAgents ? 'uncertain' : 'verifying');
  const pidText = Number.isSafeInteger(pid) ? ' (pid ' + pid + ')' : '';
  const stale = c.cmd('resume') + m.stale;
  // A refused run repeats its fixed reason only where a corrected run can launch something.
  const rerunnable = ['proposal', 'apply'].includes(workflow.phase) && (!useAgents || RESUMABLE.includes(key));
  if (call === 'alive') {
    return {
      running: true, phase, finished, required: false,
      operatorAction: fill(m.wait, pidText, c.watch) + (hold ? fill(m.runningHold, hold, c.cmd('resume')) : ''),
    };
  }
  if (call === 'unproven') {
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: fill(m.unproven, pidText, name) + '. ' + m.waitCheck + stale,
    };
  }
  // An unclosed record is never reported as stopped, at any phase: it blocks run and verify until resume closes it.
  const unclosed = open === true || call === 'orphaned';
  if (unclosed && !inFlight) {
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: fill(m.unclosed, pidText, name) + '. ' + (c.english
        ? 'If a Factory command for ' + name + ' is still running, wait; if none is, ' + stale + ' and names the next step'
        : m.waitCheck + stale + m.then + c.status),
    };
  }
  if (inFlight && call !== 'gone') {
    const child = useAgents ? 'adapter' : 'check';
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: call === 'orphaned'
        ? fill(m.orphan, pidText, child) + stale
        : fill(m.noProof, useAgents ? 'run' : 'verify', name) + '. '
          + (c.english ? 'If one is running in another terminal, wait; if none is, ' : m.waitCheck) + stale,
    };
  }
  // A refused continuation leaves the old checkpoint intact. Explain this refusal
  // before suggesting the action that previously led to it.
  if (!hold && (reason === 'BINDING_CHANGED' || reason === 'PLAN_CHANGED')) {
    return { running: false, phase, finished, required: true,
      operatorAction: reason === 'BINDING_CHANGED' ? m.bindingChanged : m.planChanged };
  }
  // Deep planning is already paid for when only the spec review reply was lost: that one call may be asked again.
  const reviewRetry = useAgents && unacceptedSpecReview(agents);
  if (workflow?.prompt?.analysisDecision?.answer === 'yes' && workflow.phase === 'proposal' && !reviewRetry
      && (!agents || key === 'uncertain' || (key === 'planning-blocked' && !fixable) || (key === 'budget' && !recoverable))) {
    const recovery = agents?.synthesisCheckpoint && !hold && key !== 'budget';
    const continueSynthesis = c.cmd('prompt --continue') + ' --resume-synthesis --json';
    // An analysis that reported no cost says so first: no estimate can resume this stage.
    const why = unknownCost?.[m === statusMessages.uk ? 1 : 0];
    return {
      running: false, phase, required: true, finished: m.analysis,
      operatorAction: recovery
        ? (m === statusMessages.uk ? 'Перегляньте продовження синтезу через ' : 'Preview synthesis recovery with ') + continueSynthesis
        : (why ? why[0].toUpperCase() + why.slice(1) + '. ' : '') + m.consent + (hold ? m.lift + c.cmd('resume') + '.' : ''),
    };
  }
  if (key === 'quick' && workflow.quickCall && !hold) {
    const returned = workflow.quickCall.phase === 'quick';
    return {
      running: false, phase, required: true,
      finished: returned ? m.quick : m.quickStop,
      operatorAction: activeChange ? (returned ? m.checks : m.reconcile) + c.report : m.quickMissing,
    };
  }
  if (key === 'human-pr' && workflow.quickCall && workflow.quickCall.phase !== 'quick' && !hold) {
    return { running: false, phase, required: true, finished, operatorAction: m.reconcile + c.report + '. ' + row };
  }
  const callResult = c.providers ? m.absent : m.lost;
  const reasonText = useAgents && RESUMABLE.includes(key) && typeof agentsNext === 'string' && agentsNext
    || rerunnable && typeof refused === 'string' && refused;
  return {
    running: false, phase,
    finished: inFlight ? (useAgents ? role + ' ' + callResult : m.spentAttempt) : finished,
    operatorAction: hold ? fill(m.hold, hold, c.cmd('resume'))
      : reasonText ? (c.english ? reasonText : m.safe) + m.then + rerun(c) : row,
    required: true,
  };
}

// The only place that turns a status into the line shown to the operator.
export function renderOperator(name, status, m = statusMessages.en) {
  const state = status.running === true ? m.running : status.running === false ? m.stopped : m.uncertain;
  return 'Factory ' + name + ': ' + state + ' | ' + m.phase + ': ' + status.phase + ' | ' + m.finished + ': '
    + (status.finished ?? m.unknown) + ' | ' + m.action + ': ' + status.operatorAction;
}

export function holdEffect(status, m = statusMessages.en) {
  return (status.running === true ? m.active : status.running === false ? m.idle : m.unsure) + m.tail;
}

const store = (cwd, kind, name) => join(cwd, '.agents/factory', kind, name + '.json');

// Private records never follow a symbolic link out of the project.
const linked = (cwd, kind) => [join(cwd, '.agents'), join(cwd, '.agents/factory'), join(cwd, '.agents/factory', kind)]
  .some(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true);

const SYMLINKED = 'Factory state paths must not be symbolic links';
const entries = name => ['running/' + name + '.json', 'running/' + name + '.json.lock', 'holds/' + name + '.json']
  .map(path => '.agents/factory/' + path);

// A state path that is not a regular file (a directory or a link, also a dangling one), shown relative.
function irregular(cwd, name) {
  return entries(name).find(path => lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isFile() === false) ?? null;
}

// What the operator has to remove by hand before any command can continue.
function obstacle(cwd, name, localized) {
  const link = ['.agents', '.agents/factory', '.agents/factory/running', '.agents/factory/holds']
    .find(path => lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isSymbolicLink() === true);
  if (link) return localized ? link : 'the symbolic link ' + link;
  const path = irregular(cwd, name);
  return localized || path === null ? path : path + ' (not a regular file)';
}

function regularOnly(cwd, name) {
  const path = irregular(cwd, name);
  if (path !== null) throw Error('Factory state path ' + path + ' is not a regular file; remove it by hand');
}

// Absent and uninspectable differ: only a state file that is proven absent means that intake has not run.
export function intakeDone(cwd, name) {
  try {
    return lstatSync(store(cwd, 'workflows', name), { throwIfNoEntry: false }) !== undefined;
  } catch {
    throw Error('Cannot inspect Factory state for ' + name + ' under .agents/factory/');
  }
}

function safeDir(cwd, kind) {
  if (linked(cwd, kind)) throw Error(SYMLINKED);
  mkdirSync(join(cwd, '.agents/factory', kind), { recursive: true, mode: 0o700 });
}

function write(file, value) {
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(value) + '\n', { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
}

function load(file) {
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return record(value) ? value : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

// An unreadable hold record still holds: the operator asked for a stop of some kind.
export function readHold(cwd, name) {
  if (linked(cwd, 'holds')) throw Error(SYMLINKED);
  const value = load(store(cwd, 'holds', name));
  if (value === null) return null;
  return HOLD_KINDS.includes(value.kind) ? value.kind : 'pause';
}

export function clearHold(cwd, name) {
  if (linked(cwd, 'holds')) throw Error(SYMLINKED);
  rmSync(store(cwd, 'holds', name), { force: true });
}

// Boot id plus kernel start time identify one process; a reused pid never matches. Null where /proc is absent.
function processIdentity(pid) {
  try {
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z') return null;
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() + ':' + fields[19];
  } catch {
    return null;
  }
}

const lockFile = (cwd, name) => store(cwd, 'running', name) + '.lock';
const refusal = message => Object.assign(Error(message), { refusal: true });

// Read-only. A record behind a symbolic link or a leftover lock is not trusted: it counts as open and unproven.
export function callInfo(cwd, name) {
  if (linked(cwd, 'running')) return { state: 'unknown', open: true, pid: null, mine: false };
  const info = recordInfo(cwd, name);
  // lstat, so a lock that is a dangling link still counts.
  return !info.open && lstatSync(lockFile(cwd, name), { throwIfNoEntry: false }) !== undefined ? { state: 'unknown', open: true, pid: info.pid, mine: false } : info;
}

function recordInfo(cwd, name) {
  return processInfo(load(store(cwd, 'running', name)));
}

export function processInfo(mark) {
  if (mark === null) return { state: 'unknown', open: false, pid: null };
  const pid = record(mark) && Number.isSafeInteger(mark.pid) && mark.pid > 0 ? mark.pid : null;
  if (record(mark) && mark.done === true) return { state: 'gone', open: false, pid };
  const info = { state: 'unknown', open: true, pid, mine: false };
  if (pid === null || mark.host !== hostname()) return info;
  info.mine = pid === process.pid;
  const identity = processIdentity(pid);
  if (typeof mark.proc === 'string' && identity !== null) return { ...info, state: identity === mark.proc ? 'alive' : 'orphaned' };
  try {
    process.kill(pid, 0);
    return { ...info, state: typeof mark.proc === 'string' ? 'orphaned' : 'unproven' };
  } catch (error) {
    return { ...info, state: error.code === 'ESRCH' ? 'orphaned' : 'unknown' };
  }
}

export const callState = (cwd, name) => callInfo(cwd, name).state;

function liveRefusal(cwd, name, prefix, info) {
  const c = commands(name, prefix);
  const m = statusMessages[storedLanguage(cwd, name)] ?? statusMessages.en;
  if (m !== statusMessages.en) return info.state === 'alive'
    ? fill(m.wait, ' (pid ' + info.pid + ')', c.watch)
    : fill(m.unclosed, '', name) + '. ' + m.waitCheck + c.cmd('resume') + m.stale;
  if (info.state === 'alive') {
    return 'A Factory call for ' + name + ' is running (pid ' + info.pid + '). Factory cannot interrupt it; it will finish and record its own result.'
      + ' Nothing was changed. Retry when ' + c.watch + ' ends';
  }
  return 'An unclosed Factory call record exists for ' + name + ' and nothing proves that call has ended. Nothing was changed.'
    + ' If no Factory command for it is running, ' + c.cmd('resume') + m.stale;
}

// State-changing commands wait for a proven live call instead of rewriting its state.
export function guardLive(cwd, name, prefix = INSTALLED_PREFIX) {
  const info = callInfo(cwd, name);
  if (info.state === 'alive' && !info.mine) throw refusal(liveRefusal(cwd, name, prefix, info));
}

// The operator runs resume after checking that no call is left; a proven live call is never closed.
export function closeStale(cwd, name) {
  if (linked(cwd, 'running')) throw Error(SYMLINKED);
  regularOnly(cwd, name);
  const info = callInfo(cwd, name);
  if (!info.open || info.state === 'alive') return false;
  const mark = load(store(cwd, 'running', name));
  write(store(cwd, 'running', name), { ...(record(mark) ? mark : {}), done: true, closedBy: 'resume' });
  rmSync(lockFile(cwd, name), { force: true }); // a leftover lock goes with the stale record
  return true;
}

export function markRunning(cwd, name, command, prefix = INSTALLED_PREFIX) {
  safeDir(cwd, 'running');
  regularOnly(cwd, name);
  const file = store(cwd, 'running', name);
  const mark = { id: randomUUID(), pid: process.pid, host: hostname(), command, startedAt: Date.now() };
  const proc = processIdentity(process.pid);
  if (proc !== null) mark.proc = proc;
  // The exclusive lock makes the check and the write one step: two simultaneous starts cannot both pass.
  try {
    writeFileSync(lockFile(cwd, name), String(process.pid), { mode: 0o600, flag: 'wx' });
  } catch (error) {
    throw error.code === 'EEXIST' ? refusal(liveRefusal(cwd, name, prefix, { state: 'unknown' })) : error;
  }
  try {
    const info = recordInfo(cwd, name);
    if (info.open && !info.mine) throw refusal(liveRefusal(cwd, name, prefix, info));
    write(file, mark);
  } finally {
    rmSync(lockFile(cwd, name), { force: true });
  }
  // The closer closes only its own record, never one opened later by another call.
  const close = () => {
    const now = load(file);
    if (record(now) && now.id === mark.id) write(file, { ...mark, done: true });
  };
  close.id = mark.id;
  return close;
}

export function effectivePhase(cwd, name, workflow, agents) {
  // Status is read-only. Withdraw stale readiness here even before a resume
  // reconciles the persisted workflow with the full verification report.
  if (workflow?.phase !== 'human-pr') return;
  if (workflow.tier === 'Quick') {
    try {
      if (!quickReady(cwd, name)) workflow.phase = 'quick';
    } catch { workflow.phase = 'quick'; }
  } else if (workflow.prompt?.cycle === 1) {
    try {
      checkProgress(join(cwd, 'openspec/changes', name), true);
      if (!currentApproval(cwd, name, agents, workflow.run)) workflow.phase = 'inspect';
    } catch { workflow.phase = 'inspect'; }
  }
}

function snapshot(cwd, name) {
  const workflowFile = store(cwd, 'workflows', name);
  const workflow = linked(cwd, 'workflows') || lstatSync(workflowFile, { throwIfNoEntry: false })?.isSymbolicLink()
    ? 'unreadable' : load(workflowFile);
  const agents = load(store(cwd, 'agents', name));
  effectivePhase(cwd, name, workflow, agents);
  const m = catalog(workflow);
  const blocked = obstacle(cwd, name, m !== statusMessages.en);
  const { state, open, pid } = callInfo(cwd, name);
  return {
    workflow, agents, activeChange: !workflow?.quickCall || hasActiveChange(cwd, name),
    // A hold behind an obstacle is not read; the obstacle alone decides the line.
    hold: blocked === null ? readHold(cwd, name) : null, call: state, open, pid, obstacle: blocked,
  };
}

// Read-only: never creates a directory or a file.
export function factoryStatus(cwd, name, options = {}) {
  return renderSnapshot(name, snapshot(cwd, name), options);
}

function renderSnapshot(name, data, options) {
  const status = operatorStatus({ name, ...options, ...data });
  return { ...status, line: renderOperator(name, status, catalog(data.workflow)) };
}

const NOT_RUN = {
  name: {
    running: 'unknown', phase: 'unknown', finished: null, required: true,
    operatorAction: 'This command was not run: repeat it with a valid change name: lowercase letters, digits and single hyphens, for example add-feature',
  },
  usage: {
    running: 'unknown', phase: 'unknown', finished: null, required: true,
    operatorAction: 'This command was not run: correct the usage shown above. ' + INSTALLED_PREFIX + 'status NAME shows the state of a change',
  },
};

// Never throws: every exit path of every command can end with an operator line.
export function operatorFor(cwd, name, options = {}) {
  if (!validName(name)) return { ...NOT_RUN.name, line: renderOperator('(invalid name)', NOT_RUN.name) };
  try {
    return factoryStatus(cwd, name, options);
  } catch {
    const status = operatorStatus({ name, workflow: 'unreadable' });
    return { ...status, line: renderOperator(name, status) };
  }
}

export const usageLine = () => renderOperator('(command not run)', NOT_RUN.usage);

const count = n => Number.isSafeInteger(n) && n >= 0;
const meterValue = n => n === null || count(n);
const pick = (value, fields) => Object.fromEntries(Object.entries(fields)
  .filter(([key, valid]) => valid(value[key])).map(([key]) => [key, value[key]]));
const counters = { tokens: meterValue, costMicros: meterValue };

function agentStatus(run) {
  if (!record(run)) return run;
  const report = pick(run, {
    phase: phase => typeof phase === 'string' && Object.hasOwn(AGENT_PHASES, phase),
    reserved: role => AGENT_ROLES.includes(role), repairs: count, planningRepairs: count,
  });
  if (record(run.usage)) report.usage = pick(run.usage, counters);
  const untested = finalUntested(run);
  if (untested.length && run.phase === 'verify') report.untested = untested;
  if (record(run.byRole)) report.byRole = Object.fromEntries(AGENT_ROLES.filter(role => record(run.byRole[role]))
    .map(role => [role, pick(run.byRole[role], { attempts: count, ...counters })]));
  return report;
}

function withProcessProof(estimate, running) {
  if (running || !estimate?.phases) return estimate;
  return { ...estimate, phases: estimate.phases.map(row => row.state === 'pending' ? { ...row, state: 'unknown' } : row) };
}

function legacyQuickEstimate(call) {
  if (Object.hasOwn(call, 'phaseDigest') || Object.hasOwn(call, 'phaseCalls')) return;
  const pricing = codexPricingFor(call.codexEstimate);
  if (!pricing || !meterValue(call.codexEstimate.estimatedMicros)) return;
  const estimate = { ...pricing, roles: ['Quick'], estimatedMicros: call.codexEstimate.estimatedMicros };
  if (isDeepStrictEqual(estimate, call.codexEstimate)) return estimate;
}

function quickStatus(workflow, running) {
  const { quickCall: call, prompt } = workflow;
  if (workflow.tier !== 'Quick' || !['quick', 'human-pr'].includes(workflow.phase) || !record(prompt)
      || !['pending', 'quick', 'budget', 'uncertain'].includes(call.phase)) return;
  const report = { phase: call.phase };
  try {
    const planned = Object.hasOwn(prompt, 'phasePlan');
    const limits = normalizeLimits(planned ? prompt.limits : prompt);
    if (!limits.initialCostMicros) return report;
    if (planned) analysisConsent(workflow, limits);
    const estimate = planned ? withProcessProof(quickEstimate(workflow), running) : legacyQuickEstimate(call);
    if (planned && !estimate) return report;
    if (record(call.usage)) report.usage = pick(call.usage, counters);
    report.usd = spending(limits, report.usage?.costMicros ?? null, estimate);
    if (estimate) report.codexEstimate = estimate;
  } catch {
    // A damaged prompt cannot supply a trusted price or budget.
  }
  return report;
}

function meter(cap, used) {
  return { cap, used, remaining: used === null ? null : Math.max(0, cap - used) };
}

// Keep the input profile, historical evidence and individual charges in the private store.
function taskBudgetStatus({ workflow, agents }, running, estimate) {
  const snapshot = checkBudget(workflow);
  if (!snapshot || !Object.hasOwn(WORKFLOW_PHASES, workflow.phase)
      || (agents && !Object.hasOwn(AGENT_PHASES, agents.phase))) throw Error('Unknown budget state');
  const limits = snapshot.calculation.limits;
  if (agents) validateAnalysis(agents, workflow);
  const effective = agents ? validateCharges(agents, snapshot) : limits;
  const outstanding = agents?.phase === 'uncertain' && agents.taskBudget.charges.length
    < AGENT_ROLES.reduce((sum, role) => sum + agents.byRole[role].attempts, 0);
  const pending = outstanding && running;
  const state = !agents ? 'provisional' : pending ? 'pending' : outstanding ? 'unknown' : 'recorded';
  const advisory = advisoryBudget(snapshot);
  const policyRun = agents ?? { repairs: 0, automation: workflow.prompt?.automation };
  const counts = retryCounts(policyRun, effective);
  // A budget-only task has no repair or completion limit: the repairs answer is shown as a forecast.
  const budgetOnly = isBudgetOnly(policyRun);
  const tokens = meter(advisory ? limits.tokens : effective.tokens, state === 'unknown' ? null : agents ? agents.usage.tokens : 0);
  const timeMs = meter(limits.timeMs, state === 'unknown' ? null : agents ? agents.timeMs : 0);
  return {
    state,
    ...(advisory && {
      mode: 'advisory',
      tokenLimit: agents ? effective.tokens ?? null : null,
      exceeded: Object.entries({ tokens, timeMs }).filter(([, meter]) => meter.used > meter.cap).map(([key]) => key),
    }),
    ...(effective.initialCostMicros && { usd: {
      ...spending(effective, state === 'unknown' ? null : agents.usage.costMicros, estimate, Boolean(agents?.taskBudget.operatorCosts)),
      // The spend notices an unlimited task announced, as in its run result.
      ...(agents && budgetOnly && isUnlimited(effective) && { notices: agents.spendNotices ?? [] }),
    } }),
    tokens, timeMs,
    repairs: budgetOnly ? { cap: null, forecast: effective.repairs, used: counts.repairs, remaining: null }
      : meter(counts.maxRepairs, counts.repairs),
    ...(!budgetOnly && counts.maxCompletions && { completions: meter(counts.maxCompletions, counts.completions) }),
    // A budget-only task has no verification count either: the verify answer is a forecast.
    verify: workflow.prompt?.automation?.budgetOnly === true
      ? { cap: null, forecast: limits.verify, used: workflow.attempts, remaining: null } : meter(limits.verify, workflow.attempts),
  };
}

// Never throws for a valid name: state that cannot be inspected is reported as unreadable.
export function statusReport(cwd, name, options = {}) {
  let found;
  try {
    found = snapshot(cwd, name);
  } catch {
    found = { workflow: 'unreadable', agents: null, hold: null };
  }
  const command = found.call === 'alive' ? load(store(cwd, 'running', name))?.command : null;
  const report = reportFromSnapshot(name, found, command, options);
  // The reasons Factory recorded for failed calls (no provider text): see .agents/factory/failures/NAME.jsonl.
  const failures = validName(name) ? readFailures(cwd, name) : [];
  if (failures.length) report.failures = failures;
  return report;
}

// What a finished task asks the person about each held review finding: copies of at most five candidates.
export function learningQuestions(run) {
  const held = Array.isArray(run?.learningCandidates) ? run.learningCandidates : [];
  return held.filter(item => record(item) && ['ref', 'topic', 'role', 'path', 'rule', 'example'].every(key => typeof item[key] === 'string'))
    .slice(0, 5).map(({ ref, topic, role, path, rule, example }) => ({ ref, topic, role, path, rule, example }));
}

export function reportFromSnapshot(name, found, command, options) {
  const { workflow, agents, hold } = found;
  const running = found.call === 'alive' && command === 'run';
  const report = {
    name, workflow: record(workflow) ? pick(workflow, {
      tier: tier => ['Quick', 'Standard', 'Strict'].includes(tier),
      phase: phase => typeof phase === 'string' && Object.hasOwn(WORKFLOW_PHASES, phase),
      attempts: count, budget: count,
    }) : workflow,
    agents: agentStatus(agents),
    hold, operator: renderSnapshot(name, found, options),
  };
  const language = workflow?.triage?.language;
  if (typeof language === 'string' && Object.hasOwn(statusMessages, language) && record(report.workflow)) report.workflow.language = language;
  // The same questions as the run result, until the person answers them.
  const questions = workflow?.phase === 'human-pr' && record(report.agents) ? learningQuestions(agents) : [];
  if (questions.length) report.agents.learningQuestions = questions;
  if (workflow?.quickCall) report.quickCall = quickStatus(workflow, running);
  const design = workflow?.design;
  if (['figma', 'image', 'project'].includes(design?.source) && validName(name)
      && [design.assets, design.warnings].every(n => Number.isSafeInteger(n) && n >= 0)) {
    report.design = { source: design.source, brief: 'openspec/changes/' + name + '/design-brief.md',
      assets: design.assets, warnings: design.warnings };
    // What the design agent's call used. It is outside the run's own totals and was taken off the run ceiling.
    const agent = design.agent;
    if (record(agent) && ['codex', 'claude', 'cursor'].includes(agent.executor)
        && ['tokens', 'costMicros'].every(key => agent[key] === null || count(agent[key])) && count(agent.timeMs) && count(agent.takenMicros)) {
      const { executor, tokens, costMicros, timeMs, takenMicros } = agent;
      report.design.agent = { executor, tokens, costUsd: costMicros === null ? null : costMicros / 1e6, timeMs, ceilingTakenUsd: takenMicros / 1e6 };
    }
  }
  const estimate = report.agents?.phase && report.workflow?.phase && ['Standard', 'Strict'].includes(workflow.tier)
    ? withProcessProof(codexEstimate(agents, workflow), running) : undefined;
  if (estimate) report.agents.codexEstimate = estimate;
  if (workflow?.taskBudget !== undefined || agents?.taskBudget !== undefined) {
    try {
      report.taskBudget = taskBudgetStatus(found, running, estimate);
      if (agents?.analysis) report.agents.analysis = analysisReport(agents);
      if (agents) {
        // Neither an unlimited ceiling nor a budget-only repair count is a number an output shows.
        report.agents.limits = { ...agents.taskBudget.effectiveLimits, repairs: report.taskBudget.repairs.cap,
          ...(isUnlimited(agents.taskBudget.effectiveLimits) && { costMicros: null }) };
        report.agents.repairs = report.taskBudget.repairs.used;
        // The same pause report as the run result, so that a restored chat can ask again.
        const pause = agents.phase === 'budget' && agents.budgetResume !== undefined
          ? ceilingReport(agents, agents.taskBudget.effectiveLimits) : null;
        if (pause) report.agents.ceilingPause = pause;
      }
    } catch {
      report.workflow = report.agents = null;
      report.taskBudget = { state: 'unavailable' };
    }
  }
  return report;
}

export function holdFactory(cwd, name, kind, options = {}) {
  if (!HOLD_KINDS.includes(kind)) throw Error('Invalid hold');
  if (!intakeDone(cwd, name)) throw Error('Run intake first');
  const inFlight = holdEffect(factoryStatus(cwd, name, options), statusMessages[storedLanguage(cwd, name)]);
  safeDir(cwd, 'holds');
  write(store(cwd, 'holds', name), { kind, at: Date.now() });
  return { hold: kind, inFlight, operator: factoryStatus(cwd, name, options) };
}
