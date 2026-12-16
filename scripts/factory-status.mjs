import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { advisoryBudget, analysisReport, checkBudget, validateAnalysis, validateCharges } from './factory-task-budget.mjs';
import { codexEstimate, spending } from './factory-usd.mjs';

export const INSTALLED_PREFIX = 'npx agent-orchestrator-kit factory ';
export const SCRIPT_PREFIX = 'node scripts/factory-workflow.mjs ';
export const HOLD_KINDS = ['pause', 'stop'];
export const AGENT_ROLES = ['Architect', 'Implementer', 'Reviewer'];

const record = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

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

const INSPECT = {
  'tasks-missing': c => 'Restore checkbox tasks in openspec/changes/' + c.name + '/tasks.md, then ' + c.cmd('resume'),
  'plan-changed': c => 'Check the reviewed plan, then ' + c.cmd('start'),
  interrupted: c => 'Inspect the interrupted verification with ' + c.report + ', then ' + c.verify,
  'no-pending-task': c => 'Leave one task unchecked in openspec/changes/' + c.name + '/tasks.md, then ' + c.verify,
};
const terminal = (c, why, manual) => 'Terminal for the role run: ' + why + ', so Factory run launches nothing more for '
  + c.name + '. Continue by hand: ' + manual;
const rerun = c => c.run + (c.providers ? ' with the same provider map and limits' : ' with the same adapter and limits');

// Each row: what has just finished, then the action. x carries reason, role and the by-hand continuation.
export const WORKFLOW_PHASES = {
  quick: ['intake', c => '/opsx:quick ' + c.name + ', then ' + c.cmd('resume')],
  proposal: ['intake', c => '/opsx:propose ' + c.name + ', then /opsx:review ' + c.name + ', then ' + c.cmd('start')],
  apply: ['specification review and reviewed start', c => '/opsx:apply ' + c.name + ' leaving the last task unchecked, then ' + c.verify],
  retry: ['verify (failed, budget remains)', c => 'Inspect evidence with ' + c.report + ', then ' + c.verify],
  verifying: ['apply', c => c.cmd('resume') + ' recovers the recorded result'],
  verified: ['verify (passed)', c => 'Complete the remaining tasks, then ' + c.cmd('resume')],
  'human-pr': ['verify (passed, all tasks done)', c => 'Human PR review. Factory has nothing left to run for ' + c.name],
  inspect: [null, (c, x) => Object.hasOwn(INSPECT, x.reason ?? '') ? INSPECT[x.reason](c) : c.cmd('resume') + ' states the exact reason'],
  exhausted: ['verify (budget exhausted)', (c, x) => 'Terminal: the verification budget is spent'
    + (x.reason === 'interrupted-exhausted' ? ' and the last verification was interrupted' : '') + ', so Factory launches nothing more for '
    + c.name + '. Review evidence with ' + c.report + '; further work needs a new change name and intake'],
  failed: ['verify (failed)', c => 'Inspect evidence with ' + c.report + ', then ' + c.cmd('resume')],
};
export const AGENT_PHASES = {
  uncertain: [null, (c, x) => terminal(c, 'the reserved ' + x.role + ' call has '
    + (c.providers ? 'no accepted result' : 'no recorded result') + ' and is never replayed', x.manual)],
  planning: ['Architect call (Tier 1 failed, repair pending)', rerun],
  review: ['Architect planning (Tier 1 passed)', c => '/opsx:review ' + c.name + ', then ' + rerun(c)],
  Implementer: ['Reviewer (changes requested)', rerun],
  Reviewer: ['Implementer', rerun],
  budget: ['role run (stopped at a usage limit)', (c, x) => x.recoverable
    ? 'Approve a higher total token limit with ' + c.run + ' --raise-tokens TOTAL, or continue by hand: ' + x.manual
    : terminal(c, 'a usage limit is reached or cannot be evaluated', x.manual)],
  blocked: ['Reviewer (blocked)', (c, x) => terminal(c, 'the reviewer identity matched the implementer or the repair allowance is spent', x.manual)],
  'planning-blocked': ['Architect planning (Tier 1 failed)', (c, x) => terminal(c, 'planning failed Tier 1 (check with ' + c.gate + ')', x.manual)],
  verify: ['Reviewer (APPROVE)', c => c.verify],
};
const RESUMABLE = ['planning', 'review', 'Implementer', 'Reviewer'];

// Pure: maps saved state to what the operator must know. It never reads or writes anything.
export function operatorStatus({
  name, prefix = INSTALLED_PREFIX, workflow = null, agents = null, hold = null, call = 'unknown', open = false, pid = null, reason, agentsNext,
  refused, obstacle = null, providers = false,
} = {}) {
  const c = commands(name, prefix, record(workflow) ? workflow.tier : undefined, agents ? agents.providers === true : providers);
  if (workflow?.prompt) c.run = INSTALLED_PREFIX + 'prompt --continue ' + name;
  const unknown = operatorAction => ({ running: 'unknown', phase: 'unknown', finished: null, operatorAction, required: true });
  // No command can get past such a path, so the manual step comes before anything else.
  if (typeof obstacle === 'string' && obstacle) {
    return unknown('Remove ' + obstacle + ' by hand: Factory never follows or replaces it. Then ' + c.status + ' names the next step');
  }
  if ((workflow !== null && !record(workflow)) || (agents !== null && !record(agents)) || (!workflow && agents)) {
    return unknown('Inspect unreadable Factory state for ' + name + ' under .agents/factory/');
  }
  if (!workflow) {
    return { running: false, phase: 'none', finished: 'nothing yet', operatorAction: c.cmd('intake') + ' FILE.json', required: true };
  }
  const useAgents = Boolean(agents) && ['proposal', 'apply'].includes(workflow.phase);
  const key = useAgents ? agents.phase : workflow.phase;
  const table = useAgents ? AGENT_PHASES : WORKFLOW_PHASES;
  if (typeof key !== 'string' || !Object.hasOwn(table, key)) {
    return unknown('Inspect unknown Factory phase for ' + name + ' under .agents/factory/');
  }
  const role = useAgents && AGENT_ROLES.includes(agents.reserved) ? agents.reserved : 'role';
  const reviewedStart = useAgents && key === 'review' && workflow.phase === 'apply';
  const by = WORKFLOW_PHASES[workflow.phase][1](c, {});
  const finished = reviewedStart ? WORKFLOW_PHASES.apply[0] : table[key][0];
  const recoverable = useAgents && ['review', 'Implementer', 'Reviewer', 'verify'].includes(agents.budgetResume);
  const row = reviewedStart ? rerun(c) + ', or continue by hand: ' + by : table[key][1](c, { reason, role, manual: by, recoverable });
  const phase = useAgents ? 'agents:' + (key === 'uncertain' && role !== 'role' ? role : key) : key;
  const inFlight = key === (useAgents ? 'uncertain' : 'verifying');
  const pidText = Number.isSafeInteger(pid) ? ' (pid ' + pid + ')' : '';
  const stale = c.cmd('resume') + ' closes the stale record';
  // A refused run repeats its fixed reason only where a corrected run can launch something.
  const rerunnable = ['proposal', 'apply'].includes(workflow.phase) && (!useAgents || RESUMABLE.includes(key));
  if (call === 'alive') {
    return {
      running: true, phase, finished, required: false,
      operatorAction: 'none: the in-flight call' + pidText + ' cannot be interrupted by Factory and will finish on its own; ' + c.watch + ' follows it'
        + (hold ? '; then operator ' + hold + ' blocks the next launch until ' + c.cmd('resume') : ''),
    };
  }
  if (call === 'unproven') {
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: 'A process' + pidText + ' is alive but cannot be proven to be a Factory call for ' + name
        + '. If a Factory command for it is running, wait; if none is, ' + stale,
    };
  }
  // An unclosed record is never reported as stopped, at any phase: it blocks run and verify until resume closes it.
  const unclosed = open === true || call === 'orphaned';
  if (unclosed && !inFlight) {
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: 'An unclosed Factory call record' + pidText + ' blocks run and verify for ' + name
        + ', and nothing proves that call has ended. If a Factory command for ' + name + ' is still running, wait; if none is, '
        + stale + ' and names the next step',
    };
  }
  if (inFlight && call !== 'gone') {
    const child = useAgents ? 'adapter' : 'check';
    return {
      running: 'unknown', phase, finished, required: true,
      operatorAction: call === 'orphaned'
        ? 'The Factory process' + pidText + ' ended without recording a result, but its ' + child + ' process may still be running. When none is left, ' + stale
        : 'No record proves whether a Factory ' + (useAgents ? 'run' : 'verify') + ' call for ' + name
          + ' is running. If one is running in another terminal, wait; if none is, ' + stale,
    };
  }
  if (workflow?.prompt?.analysisDecision && workflow.phase === 'proposal'
      && (!agents || key === 'uncertain' || key === 'planning-blocked' || (key === 'budget' && !recoverable))) {
    return {
      running: false, phase, required: true, finished: '3+1 planning stopped without an accepted plan',
      operatorAction: 'Inspect the analysis and reconcile usage. Do not replay. A new launch needs a new task and fresh consent.'
        + (hold ? ' Lift the hold with ' + c.cmd('resume') + '.' : ''),
    };
  }
  if (key === 'quick' && workflow.quickCall && !hold) {
    const returned = workflow.quickCall.phase === 'quick';
    return {
      running: false, phase, required: true,
      finished: returned ? 'Quick session returned' : 'Quick stopped, check usage and outcome',
      operatorAction: (returned ? 'Inspect checks with ' : 'Reconcile provider spend before continuing. Do not replay. Inspect with ') + c.report,
    };
  }
  const callResult = c.providers ? 'call (no accepted result)' : 'call (interrupted, result not recorded)';
  return {
    running: false, phase,
    finished: inFlight ? (useAgents ? role + ' ' + callResult : 'verify (interrupted, attempt spent)') : finished,
    operatorAction: hold ? 'Operator ' + hold + ' is active (pause and stop differ only in this label): ' + c.cmd('resume') + ' lifts it'
      : useAgents && RESUMABLE.includes(key) && typeof agentsNext === 'string' && agentsNext ? agentsNext + ', then ' + rerun(c)
        : rerunnable && typeof refused === 'string' && refused ? refused + ', then ' + rerun(c) : row,
    required: true,
  };
}

// The only place that turns a status into the line shown to the operator.
export function renderOperator(name, status) {
  const state = status.running === true ? 'RUNNING' : status.running === false
    ? 'STOPPED (nothing is running)' : 'UNKNOWN (cannot tell whether a call is running)';
  return 'Factory ' + name + ': ' + state + ' | phase: ' + status.phase + ' | finished: ' + (status.finished ?? 'unknown')
    + ' | action required: ' + status.operatorAction;
}

export function holdEffect(status) {
  const tail = ' Factory start, verify and run launch nothing until resume. pause and stop differ only in the recorded label.';
  if (status.running === true) {
    return 'The in-flight call cannot be interrupted by Factory: it runs to completion and records its result and spent attempt.'
      + ' Stopping its process by hand would leave the adapter or check process running and its result unrecorded.' + tail;
  }
  if (status.running === false) return 'No Factory call is in flight, so nothing is interrupted.' + tail;
  return 'Cannot tell whether a call is in flight. If one is, Factory cannot interrupt it and it records its result when it ends;'
    + ' if it was interrupted earlier, its attempt stays spent and it is never replayed automatically.' + tail;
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
function obstacle(cwd, name) {
  const link = ['.agents', '.agents/factory', '.agents/factory/running', '.agents/factory/holds']
    .find(path => lstatSync(join(cwd, path), { throwIfNoEntry: false })?.isSymbolicLink() === true);
  if (link) return 'the symbolic link ' + link;
  const path = irregular(cwd, name);
  return path === null ? null : path + ' (not a regular file)';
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
  const mark = load(store(cwd, 'running', name));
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

function liveRefusal(name, prefix, info) {
  const c = commands(name, prefix);
  if (info.state === 'alive') {
    return 'A Factory call for ' + name + ' is running (pid ' + info.pid + '). Factory cannot interrupt it; it will finish and record its own result.'
      + ' Nothing was changed. Retry when ' + c.watch + ' ends';
  }
  return 'An unclosed Factory call record exists for ' + name + ' and nothing proves that call has ended. Nothing was changed.'
    + ' If no Factory command for it is running, ' + c.cmd('resume') + ' closes the stale record';
}

// State-changing commands wait for a proven live call instead of rewriting its state.
export function guardLive(cwd, name, prefix = INSTALLED_PREFIX) {
  const info = callInfo(cwd, name);
  if (info.state === 'alive' && !info.mine) throw refusal(liveRefusal(name, prefix, info));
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
    throw error.code === 'EEXIST' ? refusal(liveRefusal(name, prefix, { state: 'unknown' })) : error;
  }
  try {
    const info = recordInfo(cwd, name);
    if (info.open && !info.mine) throw refusal(liveRefusal(name, prefix, info));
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

function snapshot(cwd, name) {
  const blocked = obstacle(cwd, name);
  const { state, open, pid } = callInfo(cwd, name);
  return {
    workflow: load(store(cwd, 'workflows', name)), agents: load(store(cwd, 'agents', name)),
    // A hold behind an obstacle is not read; the obstacle alone decides the line.
    hold: blocked === null ? readHold(cwd, name) : null, call: state, open, pid, obstacle: blocked,
  };
}

// Read-only: never creates a directory or a file.
export function factoryStatus(cwd, name, options = {}) {
  const status = operatorStatus({ name, ...options, ...snapshot(cwd, name) });
  return { ...status, line: renderOperator(name, status) };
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

const pick = (value, keys) => record(value)
  ? Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]])) : value;

function meter(cap, used) {
  return { cap, used, remaining: used === null ? null : Math.max(0, cap - used) };
}

// Keep the input profile, historical evidence and individual charges in the private store.
function taskBudgetStatus({ workflow, agents, call }, running) {
  const snapshot = checkBudget(workflow);
  if (!snapshot || !Object.hasOwn(WORKFLOW_PHASES, workflow.phase)
      || (agents && !Object.hasOwn(AGENT_PHASES, agents.phase))) throw Error('Unknown budget state');
  const limits = snapshot.calculation.limits;
  if (agents) validateAnalysis(agents, workflow);
  const effective = agents ? validateCharges(agents, snapshot) : limits;
  const outstanding = agents?.phase === 'uncertain' && agents.taskBudget.charges.length
    < AGENT_ROLES.reduce((sum, role) => sum + agents.byRole[role].attempts, 0);
  const pending = outstanding && call === 'alive' && running?.command === 'run';
  const state = !agents ? 'provisional' : pending ? 'pending' : outstanding ? 'unknown' : 'recorded';
  const advisory = advisoryBudget(snapshot);
  const tokens = meter(advisory ? limits.tokens : effective.tokens, state === 'unknown' ? null : agents ? agents.usage.tokens : 0);
  const timeMs = meter(limits.timeMs, state === 'unknown' ? null : agents ? agents.timeMs : 0);
  return {
    state,
    ...(advisory && {
      mode: 'advisory',
      tokenLimit: agents ? effective.tokens ?? null : null,
      exceeded: Object.entries({ tokens, timeMs }).filter(([, meter]) => meter.used > meter.cap).map(([key]) => key),
    }),
    ...(effective.initialCostMicros && { usd: spending(effective, state === 'unknown' ? null : agents.usage.costMicros, codexEstimate(agents)) }),
    tokens, timeMs,
    repairs: meter(effective.repairs, agents ? agents.repairs : 0),
    verify: meter(limits.verify, workflow.attempts),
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
  const { workflow, agents, hold } = found;
  const report = {
    name, workflow: pick(workflow, ['tier', 'phase', 'attempts', 'budget']),
    agents: pick(agents, ['phase', 'reserved', 'repairs', 'planningRepairs', 'usage', 'byRole']),
    hold, operator: operatorFor(cwd, name, options),
  };
  if (workflow?.quickCall) report.quickCall = pick(workflow.quickCall, ['phase', 'usage', 'usd', 'codexEstimate']);
  const design = workflow?.design;
  if (['figma', 'image', 'project'].includes(design?.source) && validName(name)
      && [design.assets, design.warnings].every(n => Number.isSafeInteger(n) && n >= 0)) {
    report.design = { source: design.source, brief: 'openspec/changes/' + name + '/design-brief.md',
      assets: design.assets, warnings: design.warnings };
  }
  const estimate = codexEstimate(agents);
  if (estimate) report.agents.codexEstimate = estimate;
  if (workflow?.taskBudget !== undefined || agents?.taskBudget !== undefined) {
    try {
      const mark = found.call === 'alive' ? load(store(cwd, 'running', name)) : null;
      report.taskBudget = taskBudgetStatus(found, mark);
      if (agents?.analysis) report.agents.analysis = analysisReport(agents);
      if (agents) report.agents.limits = agents.taskBudget.effectiveLimits;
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
  const inFlight = holdEffect(factoryStatus(cwd, name, options));
  safeDir(cwd, 'holds');
  write(store(cwd, 'holds', name), { kind, at: Date.now() });
  return { hold: kind, inFlight, operator: factoryStatus(cwd, name, options) };
}
