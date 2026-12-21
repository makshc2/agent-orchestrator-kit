import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGENT_PHASES, INSTALLED_PREFIX, SCRIPT_PREFIX, WORKFLOW_PHASES, callInfo, callState, clearHold, closeStale, factoryStatus,
  guardLive, holdEffect, holdFactory, markRunning, operatorFor, operatorStatus, readHold, renderOperator, statusReport,
  usageLine, validName, learningQuestions,
} from '../scripts/factory-status.mjs';
import { readPlan } from '../scripts/factory.mjs';
import { workflow } from '../scripts/factory-workflow.mjs';
import { phaseCharge, phasePlanFor, phaseRow } from '../scripts/factory-phase-models.mjs';
// A namespace import keeps the earlier tests runnable before the role script gains its new export.
import * as roles from '../scripts/factory-agents.mjs';
import { statusReply } from './fixtures/factory-auth.js';

const runAgents = (...args) => roles.runAgents(...args);
const blockedRun = (...args) => roles.blockedRun(...args);

const root = fileURLToPath(new URL('../', import.meta.url));
const K = 'npx agent-orchestrator-kit ';
const P = INSTALLED_PREFIX;
test('older automatic stops after the last repair do not suggest an unapproved verify', () => {
  const workflow = { phase: 'apply', tier: 'Standard', triage: { language: 'uk' },
    prompt: { cycle: 1, limits: { repairs: 1, costMicros: 10000000 } } };
  const agents = { phase: 'budget', previous: 'Budget stop', repairs: 1, usage: { costMicros: 1272026 },
    taskBudget: { calls: [{ role: 'Reviewer' }] } };
  const status = operatorStatus({ name: 'demo', workflow, agents, call: 'gone' });
  assert.match(status.operatorAction, /вичерпано.*не збережено.*рев’ю коду/);
  assert.doesNotMatch(status.operatorAction, /factory verify/);
});
// Proof of a live process needs /proc; elsewhere a live pid is reported as unknown, never as running.
const proof = existsSync('/proc/self/stat');
const REPORT = K + 'factory report demo';
const WATCH = K + 'factory watch demo';
const RUN = P + 'run demo --adapter ADAPTER.mjs --limits LIMITS.json with the same adapter and limits';
const RESUME = P + 'resume demo';
const STALE = RESUME + ' closes the stale record';
const UNCLOSED = pid => 'An unclosed Factory call record' + pid + ' blocks run and verify for demo, and nothing proves that call has ended.'
  + ' If a Factory command for demo is still running, wait; if none is, ' + STALE + ' and names the next step';
const WAIT = 'none: the in-flight call (pid 7) cannot be interrupted by Factory and will finish on its own; ' + WATCH + ' follows it';
const PROPOSAL = '/opsx:propose demo, then /opsx:review demo, then ' + P + 'start demo';
const APPLY = '/opsx:apply demo leaving the last task unchecked, then ' + P + 'verify demo';
const HOLD = kind => 'Operator ' + kind + ' is active (pause and stop differ only in this label): ' + RESUME + ' lifts it';
const terminal = (why, manual) => 'Terminal for the role run: ' + why + ', so Factory run launches nothing more for demo. Continue by hand: ' + manual;
const w = (phase, tier = 'Standard') => ({ identity: 'ticket:PRIVATE', budget: 2, tier, reason: 'standard-scope', attempts: 0, phase });

test('a refusal to continue explains the changed inputs before the older stall, without hiding a live call', () => {
  const workflow = { ...w('failed', 'Strict'), triage: { language: 'uk' }, prompt: { cycle: 1 } };
  const agents = { phase: 'blocked', stopReason: 'stalled', automation: { budgetOnly: true }, verifyStall: { repeats: 3 } };
  const show = (reason, call = 'gone') => operatorStatus({ name: 'demo', workflow, agents, reason, call });
  assert.match(show().operatorAction, /тричі/);
  for (const [reason, words] of [['BINDING_CHANGED', /шлях.*провайдер/], ['PLAN_CHANGED', /схвален.*план/]]) {
    const status = show(reason);
    assert.equal(status.phase, 'agents:blocked');
    assert.match(status.operatorAction, words);
    assert.doesNotMatch(status.operatorAction, /тричі/);
    assert.equal(show(reason, 'alive').running, true);
    assert.equal(show(reason, 'unproven').running, 'unknown');
  }
});

test('Quick keeps reconciliation visible even with verified work ready for review', () => {
  for (const phase of ['uncertain', 'budget', 'pending']) {
    const workflow = { ...w('human-pr', 'Quick'), quickCall: { phase } };
    const status = operatorStatus({ name: 'demo', workflow, call: 'gone' });
    assert.equal(status.phase, 'human-pr');
    assert.match(status.operatorAction, /Reconcile provider spend.*Do not replay.*report demo.*Human PR/);
  }
});
const a = (phase, reserved) => ({ phase, reserved, previous: 'PRIVATE summary', usage: { tokens: 1, costMicros: 1 } });

// [label, input, running, phase, finished, operatorAction, required]
const table = [
  ['no state', {}, false, 'none', 'nothing yet', P + 'intake demo FILE.json', true],
  ['quick', { workflow: w('quick', 'Quick') }, false, 'quick', 'intake', '/opsx:quick demo, then ' + RESUME, true],
  ['proposal', { workflow: w('proposal') }, false, 'proposal', 'intake', PROPOSAL, true],
  ['apply', { workflow: w('apply') }, false, 'apply', 'specification review and reviewed start', APPLY, true],
  ['apply Strict', { workflow: w('apply', 'Strict') }, false, 'apply', 'specification review and reviewed start', APPLY + ' --reviewed', true],
  ['retry', { workflow: w('retry') }, false, 'retry', 'verify (failed, budget remains)',
    'Inspect evidence with ' + REPORT + ', then ' + P + 'verify demo', true],
  ['retry Strict', { workflow: w('retry', 'Strict') }, false, 'retry', 'verify (failed, budget remains)',
    'Inspect evidence with ' + REPORT + ', then ' + P + 'verify demo --reviewed', true],
  ['verifying alive', { workflow: w('verifying'), call: 'alive', pid: 7 }, true, 'verifying', 'apply', WAIT, false],
  ['verifying gone', { workflow: w('verifying'), call: 'gone' }, false, 'verifying', 'verify (interrupted, attempt spent)',
    RESUME + ' recovers the recorded result', true],
  ['verifying without record', { workflow: w('verifying') }, 'unknown', 'verifying', 'apply',
    'No record proves whether a Factory verify call for demo is running. If one is running in another terminal, wait; if none is, ' + STALE, true],
  ['verifying orphaned', { workflow: w('verifying'), call: 'orphaned', pid: 7 }, 'unknown', 'verifying', 'apply',
    'The Factory process (pid 7) ended without recording a result, but its check process may still be running. When none is left, ' + STALE, true],
  ['verifying unproven', { workflow: w('verifying'), call: 'unproven', pid: 7 }, 'unknown', 'verifying', 'apply',
    'A process (pid 7) is alive but cannot be proven to be a Factory call for demo. If a Factory command for it is running, wait; if none is, ' + STALE, true],
  ['unproven between calls', { workflow: w('verified'), call: 'unproven' }, 'unknown', 'verified', 'verify (passed)',
    'A process is alive but cannot be proven to be a Factory call for demo. If a Factory command for it is running, wait; if none is, ' + STALE, true],
  ['orphaned record after the call', { workflow: w('verified'), call: 'orphaned', pid: 7 }, 'unknown', 'verified', 'verify (passed)',
    UNCLOSED(' (pid 7)'), true],
  ['dead pid record at agents review', { workflow: w('proposal'), agents: a('review'), call: 'orphaned', open: true, pid: 7 }, 'unknown',
    'agents:review', 'Architect planning (Tier 1 passed)', UNCLOSED(' (pid 7)'), true],
  ['other-host record at agents review', { workflow: w('proposal'), agents: a('review'), open: true, pid: 7 }, 'unknown',
    'agents:review', 'Architect planning (Tier 1 passed)', UNCLOSED(' (pid 7)'), true],
  ['unreadable record under a hold', { workflow: w('apply'), hold: 'pause', open: true }, 'unknown', 'apply',
    'specification review and reviewed start', UNCLOSED(''), true],
  ['verified', { workflow: w('verified') }, false, 'verified', 'verify (passed)', 'Complete the remaining tasks, then ' + RESUME, true],
  ['human-pr', { workflow: w('human-pr') }, false, 'human-pr', 'verify (passed, all tasks done)',
    'Human PR review. Factory has nothing left to run for demo', true],
  ['inspect from disk', { workflow: w('inspect') }, false, 'inspect', null, RESUME + ' states the exact reason', true],
  ['inspect tasks missing', { workflow: w('inspect'), reason: 'tasks-missing' }, false, 'inspect', null,
    'Restore checkbox tasks in openspec/changes/demo/tasks.md, then ' + RESUME, true],
  ['inspect plan changed', { workflow: w('inspect'), reason: 'plan-changed' }, false, 'inspect', null,
    'Check the reviewed plan, then ' + P + 'start demo', true],
  ['inspect interrupted', { workflow: w('inspect', 'Strict'), reason: 'interrupted' }, false, 'inspect', null,
    'Inspect the interrupted verification with ' + REPORT + ', then ' + P + 'verify demo --reviewed', true],
  ['inspect no pending task', { workflow: w('inspect'), reason: 'no-pending-task' }, false, 'inspect', null,
    'Leave one task unchecked in openspec/changes/demo/tasks.md, then ' + P + 'verify demo', true],
  ['inspect inherited reason', { workflow: w('inspect'), reason: 'constructor' }, false, 'inspect', null, RESUME + ' states the exact reason', true],
  ['exhausted', { workflow: w('exhausted') }, false, 'exhausted', 'verify (budget exhausted)',
    'Terminal: the verification budget is spent, so Factory launches nothing more for demo. Review evidence with ' + REPORT
    + '; further work needs a new change name and intake', true],
  ['exhausted interrupted', { workflow: w('exhausted'), reason: 'interrupted-exhausted' }, false, 'exhausted', 'verify (budget exhausted)',
    'Terminal: the verification budget is spent and the last verification was interrupted, so Factory launches nothing more for demo.'
    + ' Review evidence with ' + REPORT + '; further work needs a new change name and intake', true],
  ['failed', { workflow: w('failed') }, false, 'failed', 'verify (failed)', 'Inspect evidence with ' + REPORT + ', then ' + RESUME, true],
  ['direct script commands', { workflow: w('retry', 'Strict'), prefix: SCRIPT_PREFIX }, false, 'retry', 'verify (failed, budget remains)',
    'Inspect evidence with node bin/agent-orchestrator.js factory report demo, then node scripts/factory-workflow.mjs verify demo --reviewed', true],
  ['direct script run', { workflow: w('apply'), agents: a('Reviewer'), prefix: SCRIPT_PREFIX }, false, 'agents:Reviewer', 'Implementer',
    'node scripts/factory-agents.mjs run demo ADAPTER.mjs LIMITS.json with the same adapter and limits', true],
  ['agents uncertain alive', { workflow: w('proposal'), agents: a('uncertain', 'Architect'), call: 'alive', pid: 7 }, true,
    'agents:Architect', null, WAIT, false],
  ['agents uncertain gone', { workflow: w('apply'), agents: a('uncertain', 'Implementer'), call: 'gone' }, false,
    'agents:Implementer', 'Implementer call (interrupted, result not recorded)',
    terminal('the reserved Implementer call has no recorded result and is never replayed', APPLY), true],
  ['agents uncertain without record', { workflow: w('apply'), agents: a('uncertain', 'Reviewer') }, 'unknown', 'agents:Reviewer', null,
    'No record proves whether a Factory run call for demo is running. If one is running in another terminal, wait; if none is, ' + STALE, true],
  ['agents uncertain orphaned', { workflow: w('apply'), agents: a('uncertain', 'Reviewer'), call: 'orphaned' }, 'unknown', 'agents:Reviewer', null,
    'The Factory process ended without recording a result, but its adapter process may still be running. When none is left, ' + STALE, true],
  ['agents uncertain without role', { workflow: w('apply'), agents: a('uncertain'), call: 'gone' }, false,
    'agents:uncertain', 'role call (interrupted, result not recorded)',
    terminal('the reserved role call has no recorded result and is never replayed', APPLY), true],
  ['agents planning', { workflow: w('proposal'), agents: a('planning') }, false, 'agents:planning',
    'Architect call (Tier 1 failed, repair pending)', RUN, true],
  ['agents review', { workflow: w('proposal'), agents: a('review') }, false, 'agents:review', 'Architect planning (Tier 1 passed)',
    '/opsx:review demo, then ' + RUN, true],
  ['agents review after reviewed start', { workflow: w('apply'), agents: a('review') }, false, 'agents:review',
    'specification review and reviewed start', RUN + ', or continue by hand: ' + APPLY, true],
  ['agents Implementer', { workflow: w('apply'), agents: a('Implementer') }, false, 'agents:Implementer', 'Reviewer (changes requested)', RUN, true],
  ['agents Reviewer', { workflow: w('apply'), agents: a('Reviewer') }, false, 'agents:Reviewer', 'Implementer', RUN, true],
  ['agents Reviewer between calls', { workflow: w('apply'), agents: a('Reviewer'), call: 'alive', pid: 7 }, true, 'agents:Reviewer', 'Implementer', WAIT, false],
  ['agents budget', { workflow: w('apply'), agents: a('budget') }, false, 'agents:budget', 'role run (stopped at a usage limit)',
    terminal('a usage limit is reached or cannot be evaluated', APPLY), true],
  ['agents blocked', { workflow: w('apply'), agents: a('blocked'), agentsNext: 'ignored for a terminal phase' }, false, 'agents:blocked',
    'Reviewer (blocked)', terminal('the reviewer identity matched the implementer or the repair allowance is spent', APPLY), true],
  ['agents planning-blocked', { workflow: w('proposal'), agents: a('planning-blocked') }, false, 'agents:planning-blocked',
    'Architect planning (Tier 1 failed)', terminal('planning failed Tier 1 (check with ' + K + 'gate-check --review demo)', PROPOSAL), true],
  ['agents verify', { workflow: w('apply'), agents: a('verify') }, false, 'agents:verify', 'Reviewer (APPROVE)', P + 'verify demo', true],
  ['agents verify Strict', { workflow: w('apply', 'Strict'), agents: a('verify') }, false, 'agents:verify', 'Reviewer (APPROVE)',
    P + 'verify demo --reviewed', true],
  ['refused run names the cause and the command', { workflow: w('proposal'), agents: a('review'),
    agentsNext: 'Check specification review and workflow start' }, false, 'agents:review', 'Architect planning (Tier 1 passed)',
    'Check specification review and workflow start, then ' + RUN, true],
  ['workflow wins after apply', { workflow: w('verified'), agents: a('verify'), agentsNext: 'ignored' }, false, 'verified', 'verify (passed)',
    'Complete the remaining tasks, then ' + RESUME, true],
  ['pause stopped', { workflow: w('apply'), hold: 'pause' }, false, 'apply', 'specification review and reviewed start', HOLD('pause'), true],
  ['stop stopped', { workflow: w('verified'), hold: 'stop' }, false, 'verified', 'verify (passed)', HOLD('stop'), true],
  ['pause running', { workflow: w('verifying'), hold: 'pause', call: 'alive', pid: 7 }, true, 'verifying', 'apply',
    WAIT + '; then operator pause blocks the next launch until ' + RESUME, false],
  ['unreadable workflow', { workflow: 'unreadable' }, 'unknown', 'unknown', null, 'Inspect unreadable Factory state for demo under .agents/factory/', true],
  ['unreadable agents', { workflow: w('apply'), agents: 'unreadable' }, 'unknown', 'unknown', null,
    'Inspect unreadable Factory state for demo under .agents/factory/', true],
  ['agents without workflow', { agents: a('review') }, 'unknown', 'unknown', null, 'Inspect unreadable Factory state for demo under .agents/factory/', true],
  ['unknown workflow phase', { workflow: w('archived') }, 'unknown', 'unknown', null, 'Inspect unknown Factory phase for demo under .agents/factory/', true],
  ['missing workflow phase', { workflow: w(undefined) }, 'unknown', 'unknown', null, 'Inspect unknown Factory phase for demo under .agents/factory/', true],
  ['unknown agents phase', { workflow: w('apply'), agents: a('Architect') }, 'unknown', 'unknown', null,
    'Inspect unknown Factory phase for demo under .agents/factory/', true],
  ['inherited key is not a phase', { workflow: w('constructor') }, 'unknown', 'unknown', null,
    'Inspect unknown Factory phase for demo under .agents/factory/', true],
];

test('operator status fixture table covers every state', () => {
  for (const [label, input, running, phase, finished, operatorAction, required] of table) {
    const frozen = JSON.stringify(input);
    const status = operatorStatus({ name: 'demo', ...input });
    assert.deepEqual(status, { running, phase, finished, operatorAction, required }, label);
    assert.equal(JSON.stringify(input), frozen, label);
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE/, label);
    // Every action names a literal command or the private state directory, or says that nothing is left to run.
    assert.match(operatorAction, /npx agent-orchestrator-kit \S|node (scripts|bin)\/\S|\.agents\/factory\/|nothing left to run/, label);
    if (running === true) assert.ok(!required && operatorAction.startsWith('none: '), label);
    // An unclosed record is never shown as stopped, and its way out is always the literal resume command.
    if (input.open === true || input.call === 'orphaned' || input.call === 'unproven') {
      assert.ok(running === 'unknown' && operatorAction.includes(STALE), label);
    }
  }
  const seen = new Set(table.map(row => row[3]));
  for (const phase of Object.keys(WORKFLOW_PHASES)) assert.ok(seen.has(phase), phase);
  for (const phase of Object.keys(AGENT_PHASES)) assert.ok(seen.has('agents:' + phase), phase);
  for (const role of ['Architect', 'Implementer', 'Reviewer']) assert.ok(seen.has('agents:' + role), role);
});

test('phase tables match the phases the scripts can save', () => {
  const flow = readFileSync(join(root, 'scripts/factory-workflow.mjs'), 'utf8');
  const saved = new Set([...flow.matchAll(/finish\('([a-z-]+)'/g), ...flow.matchAll(/state\.phase = '([a-z-]+)'/g)].map(m => m[1]));
  assert.deepEqual([...saved].sort(), Object.keys(WORKFLOW_PHASES).sort());
  const reasons = new Set([...flow.matchAll(/finish\('[a-z-]+', [^\n]*, true, '([a-z-]+)'\)/g)].map(m => m[1]));
  assert.deepEqual([...reasons].sort(), ['interrupted', 'interrupted-exhausted', 'no-pending-task', 'plan-changed', 'tasks-missing']);
  for (const reason of reasons) {
    const phase = reason === 'interrupted-exhausted' ? 'exhausted' : 'inspect';
    assert.notEqual(operatorStatus({ name: 'demo', workflow: w(phase), reason }).operatorAction,
      operatorStatus({ name: 'demo', workflow: w(phase) }).operatorAction, reason);
  }
  const agents = readFileSync(join(root, 'scripts/factory-agents.mjs'), 'utf8');
  const list = agents.match(/const phases = \[([^\]]+)\];/)[1].split(',').map(item => item.trim().replace(/'/g, ''));
  assert.deepEqual(list.sort(), Object.keys(AGENT_PHASES).sort());
});

test('one renderer states running, phase, finished and action on every path', () => {
  const line = input => renderOperator('demo', operatorStatus({ name: 'demo', ...input }));
  assert.equal(line({ workflow: w('verified') }),
    'Factory demo: STOPPED (nothing is running) | phase: verified | finished: verify (passed) | action required: Complete the remaining tasks, then ' + RESUME);
  assert.equal(line({ workflow: w('verifying'), call: 'alive', pid: 7 }),
    'Factory demo: RUNNING | phase: verifying | finished: apply | action required: ' + WAIT);
  assert.equal(line({ workflow: 'unreadable' }),
    'Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown | action required: Inspect unreadable Factory state for demo under .agents/factory/');
  for (const [, input] of table) assert.match(line(input), /^Factory demo: (RUNNING|STOPPED|UNKNOWN)[^\n]* \| action required: \S/);
  assert.match(holdEffect({ running: true }), /^The in-flight call cannot be interrupted by Factory: it runs to completion/);
  assert.match(holdEffect({ running: true }), /by hand would leave the adapter or check process running and its result unrecorded/);
  assert.match(holdEffect({ running: false }), /^No Factory call is in flight/);
  assert.match(holdEffect({ running: 'unknown' }), /^Cannot tell whether a call is in flight/);
  for (const running of [true, false, 'unknown']) {
    assert.match(holdEffect({ running }), /pause and stop differ only in the recorded label\.$/);
    assert.doesNotMatch(holdEffect({ running }), /To interrupt|stop its process/);
  }
  for (const name of ['../x', 'archive', '', undefined, 'a'.repeat(101), 'Bad']) {
    assert.ok(!validName(name));
    const refused = operatorFor('/nonexistent', name);
    assert.equal(refused.line, 'Factory (invalid name): UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown'
      + ' | action required: This command was not run: repeat it with a valid change name: lowercase letters, digits and single hyphens, for example add-feature');
    assert.deepEqual([refused.running, refused.required], ['unknown', true]);
  }
  assert.ok(validName('demo-2'));
  assert.equal(usageLine(), 'Factory (command not run): UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown'
    + ' | action required: This command was not run: correct the usage shown above. ' + P + 'status NAME shows the state of a change');
});

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'status-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const put = (path, value) => {
    mkdirSync(join(cwd, path, '..'), { recursive: true });
    writeFileSync(join(cwd, path), typeof value === 'string' ? value : JSON.stringify(value));
  };
  return { cwd, put };
}

// Same identity the module stores: boot id plus kernel start time of the process.
function identity(pid) {
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() + ':' + stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

// A detached grandchild is reaped by the system, so its exit is visible while spawnSync blocks this process.
function sleeper(ms) {
  const pid = Number(spawnSync(process.execPath, ['-e', `
    const child = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, ${ms})'], { detached: true, stdio: 'ignore' });
    child.unref();
    console.log(child.pid);
  `], { encoding: 'utf8' }).stdout);
  assert.ok(pid > 0);
  return { pid, mark: { pid, host: hostname(), command: 'verify', startedAt: 1, ...(proof ? { proc: identity(pid) } : {}) } };
}

const MARK = '.agents/factory/running/demo.json';

test('only an approved enhanced schedule triggers interrupted analysis guidance', () => {
  const step = answer => operatorStatus({ name: 'demo',
    workflow: { ...w('proposal', 'Strict'), prompt: { analysisDecision: { answer } } } });
  assert.match(step('yes').finished, /In-depth planning/);
  assert.equal(step('no').finished, 'intake');
});

test('a Deep planning task that lost only its spec review reply offers the same continue command', () => {
  const workflow = { ...w('proposal', 'Strict'), triage: { language: 'en' },
    prompt: { cycle: 1, analysisDecision: { answer: 'yes' }, limits: { repairs: 2, costMicros: 10000000 } } };
  const stuck = () => ({ ...a('uncertain', 'Reviewer'), specRounds: [2],
    byRole: { Architect: { attempts: 2 }, Implementer: { attempts: 0 }, Reviewer: { attempts: 1 } },
    taskBudget: { charges: [{ role: 'Architect' }, { role: 'Architect' }, { role: 'Reviewer' }] },
    usage: { tokens: 1000, costMicros: 326000 } });
  const action = agents => operatorStatus({ name: 'demo', workflow, agents, call: 'gone' }).operatorAction;
  assert.match(action(stuck()), /prompt --continue demo/);
  assert.doesNotMatch(action(stuck()), /new task|new consent/i);
  // Without a recorded charge the call may have been paid for twice, so the paid analysis is not asked again.
  const unpaid = stuck();
  unpaid.taskBudget.charges.pop();
  assert.doesNotMatch(action(unpaid), /prompt --continue demo/);
  assert.match(action({ ...stuck(), phase: 'planning-blocked', reserved: undefined }), /new task|new consent/i);
});

test('status reads without writing and reports unreadable state as unknown', t => {
  const { cwd, put } = project(t);
  assert.equal(factoryStatus(cwd, 'demo').phase, 'none');
  assert.deepEqual(readdirSync(cwd), []);
  put('.agents/factory/workflows/demo.json', '{');
  const broken = statusReport(cwd, 'demo');
  assert.equal(broken.workflow, 'unreadable');
  assert.equal(broken.operator.running, 'unknown');
  assert.equal(operatorFor(cwd, 'demo').line, broken.operator.line);
  put('.agents/factory/workflows/demo.json', { ...w('verified'), triage: { signals: { paths: ['PRIVATE'] } } });
  put('.agents/factory/agents/demo.json', a('verify'));
  const report = statusReport(cwd, 'demo');
  assert.deepEqual(report.workflow, { tier: 'Standard', phase: 'verified', attempts: 0, budget: 2 });
  assert.deepEqual(report.agents, { phase: 'verify', usage: { tokens: 1, costMicros: 1 } });
  assert.equal(report.operator.line, renderOperator('demo', report.operator));
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
  assert.deepEqual(readdirSync(join(cwd, '.agents/factory')).sort(), ['agents', 'workflows']);
});

test('legacy Quick shows saved rates and totals without forwarding unchecked strings or accepting stripped plans', t => {
  const { cwd, put } = project(t);
  const prompt = { repairs: 0, initialCostMicros: 10000, costMicros: 1000000 };
  const codexEstimate = { model: 'gpt-6.2-sol', source: 'session',
    usdPerMillion: { input: 2, cacheRead: 0.1, output: 10 }, roles: ['Quick'], estimatedMicros: 27 };
  const usage = { tokens: 7, costMicros: 27 };
  const usd = { initialUsd: 0.01, ceilingUsd: 1, allocatedUsd: 0.01, spentUsd: 0.000027,
    remainingUsd: 0.999973, codexEstimatedUsd: 0.000027 };
  const quickCall = { phase: 'quick', usage, usd, codexEstimate };
  const show = patch => {
    put('.agents/factory/workflows/demo.json', { ...w('quick', 'Quick'), prompt, quickCall: { ...quickCall, ...patch } });
    const report = statusReport(cwd, 'demo');
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE|claude-other/);
    return report.quickCall;
  };
  assert.deepEqual(show({ next: 'PRIVATE', usd: { ...usd, session: 'PRIVATE' }, usage: { ...usage, model: 'PRIVATE' } }), quickCall);
  for (const patch of [{ model: 'claude-other' }, { roles: ['PRIVATE'] }, { source: 'PRIVATE' },
    { usdPerMillion: { ...codexEstimate.usdPerMillion, leak: 'PRIVATE' } }, { estimatedMicros: 'PRIVATE' }]) {
    assert.equal(show({ codexEstimate: { ...codexEstimate, ...patch } }).codexEstimate, undefined);
  }
  assert.equal(show({ phaseDigest: 'PRIVATE', phaseCalls: [] }).codexEstimate, undefined);
  assert.equal(show({ phase: 'PRIVATE' }), undefined);
});

test('a Quick reservation needs a live run to be pending and its own digest to identify the model', t => {
  const { cwd, put } = project(t);
  const triage = { recommended: 'Quick', signals: { files: 1 } };
  const phasePlan = phasePlanFor({ tier: 'Quick', assessment: triage, executors: { Quick: 'codex' },
    repairs: 0, tokens: 25000 }, { source: 'bundled' });
  const prompt = { limits: { repairs: 0, initialCostMicros: 10000, costMicros: 1000000 }, phasePlan };
  const show = (phase = 'pending', phaseDigest = phasePlan.digest) => {
    put('.agents/factory/workflows/demo.json', { ...w('quick', 'Quick'), triage, prompt,
      quickCall: { phase, phaseDigest, phaseCalls: [] } });
    return statusReport(cwd, 'demo').quickCall.codexEstimate;
  };
  assert.equal(show().phases[0].state, 'unknown');
  const verify = markRunning(cwd, 'demo', 'verify');
  assert.equal(show().phases[0].state, 'unknown');
  verify();
  const run = markRunning(cwd, 'demo', 'run');
  assert.equal(show().phases[0].state, proof ? 'pending' : 'unknown');
  assert.equal(show('uncertain').phases[0].state, 'unknown');
  assert.equal(show('pending', 'PRIVATE'), undefined);
  run();
  const charge = phaseCharge(phaseRow(phasePlan, 'Quick', 1), { tokens: 10, inputTokens: 8, outputTokens: 2 });
  put('.agents/factory/workflows/demo.json', { ...w('human-pr', 'Quick'), triage, prompt,
    quickCall: { phase: 'quick', phaseDigest: phasePlan.digest, phaseCalls: [charge],
      usage: { tokens: charge.tokens, costMicros: charge.costMicros } } });
  assert.equal(statusReport(cwd, 'demo').quickCall.codexEstimate.estimatedMicros, 2);
});

test('a call counts as running only with proof and its record is never overwritten', t => {
  const { cwd, put } = project(t);
  assert.deepEqual(callInfo(cwd, 'demo'), { state: 'unknown', open: false, pid: null });
  const end = markRunning(cwd, 'demo', 'verify');
  assert.equal(callState(cwd, 'demo'), proof ? 'alive' : 'unproven');
  const own = JSON.parse(readFileSync(join(cwd, MARK), 'utf8'));
  assert.deepEqual([own.pid, own.host, own.command, typeof own.proc], [process.pid, hostname(), 'verify', proof ? 'string' : 'undefined']);
  assert.deepEqual(Object.keys(own).sort(), ['command', 'host', 'id', 'pid', ...(proof ? ['proc'] : []), 'startedAt']);
  guardLive(cwd, 'demo');
  assert.equal(closeStale(cwd, 'demo'), !proof);
  const again = markRunning(cwd, 'demo', 'verify');
  end();
  assert.equal(callInfo(cwd, 'demo').open, true, 'a closer closes only its own record');
  again();
  assert.deepEqual(callInfo(cwd, 'demo'), { state: 'gone', open: false, pid: process.pid });
  assert.equal(closeStale(cwd, 'demo'), false);
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  for (const mark of [{ pid: dead, host: hostname() }, { pid: dead, host: hostname(), proc: 'boot:1' }, { pid: process.pid, host: hostname(), proc: 'boot:1' }]) {
    put(MARK, mark);
    assert.equal(callState(cwd, 'demo'), 'orphaned', JSON.stringify(mark));
  }
  put(MARK, { pid: process.pid, host: hostname() });
  assert.equal(callState(cwd, 'demo'), 'unproven');
  if (proof) {
    // Proof needs both halves: another boot or another start time is a different process behind the same pid.
    const [boot, started] = identity(process.pid).split(':');
    for (const proc of ['00000000-0000-0000-0000-000000000000:' + started, boot + ':1']) {
      put(MARK, { pid: process.pid, host: hostname(), proc });
      assert.equal(callState(cwd, 'demo'), 'orphaned', proc);
    }
  }
  put('.agents/factory/workflows/demo.json', w('human-pr'));
  assert.equal(factoryStatus(cwd, 'demo').running, 'unknown');
  for (const mark of [{ pid: process.pid, host: hostname() + '-other', proc: own.proc }, { pid: 0, host: hostname() }, '{', '[]']) {
    put(MARK, mark);
    assert.deepEqual([callState(cwd, 'demo'), callInfo(cwd, 'demo').open], ['unknown', true], JSON.stringify(mark));
    assert.throws(() => markRunning(cwd, 'demo', 'verify'), /^Error: An unclosed Factory call record exists for demo .* resume demo closes the stale record$/);
  }
  assert.equal(closeStale(cwd, 'demo'), true);
  assert.equal(callState(cwd, 'demo'), 'gone');
  // A start that another command is making right now holds an exclusive lock; a leftover lock counts as an unclosed record.
  put(MARK + '.lock', '1');
  const closed = readFileSync(join(cwd, MARK), 'utf8');
  assert.deepEqual([callState(cwd, 'demo'), callInfo(cwd, 'demo').open, factoryStatus(cwd, 'demo').running], ['unknown', true, 'unknown']);
  assert.throws(() => markRunning(cwd, 'demo', 'verify'), { refusal: true, message: /^An unclosed Factory call record exists for demo / });
  assert.equal(readFileSync(join(cwd, MARK), 'utf8'), closed);
  assert.ok(existsSync(join(cwd, MARK + '.lock')));
  assert.equal(closeStale(cwd, 'demo'), true);
  assert.ok(!existsSync(join(cwd, MARK + '.lock')));
  markRunning(cwd, 'demo', 'verify')();
  assert.deepEqual([callState(cwd, 'demo'), existsSync(join(cwd, MARK + '.lock'))], ['gone', false]);
  const other = sleeper(3000);
  put(MARK, other.mark);
  assert.equal(callState(cwd, 'demo'), proof ? 'alive' : 'unproven');
  const before = readFileSync(join(cwd, MARK), 'utf8');
  assert.throws(() => markRunning(cwd, 'demo', 'run'), proof
    ? { message: 'A Factory call for demo is running (pid ' + other.pid + '). Factory cannot interrupt it; it will finish and record its own result.'
      + ' Nothing was changed. Retry when ' + WATCH + ' ends' }
    : /unclosed Factory call record/);
  assert.equal(readFileSync(join(cwd, MARK), 'utf8'), before);
  if (proof) {
    assert.throws(() => guardLive(cwd, 'demo', SCRIPT_PREFIX), /Retry when node bin\/agent-orchestrator\.js factory watch demo ends$/);
    assert.equal(closeStale(cwd, 'demo'), false);
    assert.match(factoryStatus(cwd, 'demo').line, new RegExp('^Factory demo: RUNNING \\| phase: human-pr .*in-flight call \\(pid ' + other.pid + '\\) cannot be interrupted'));
  }
  const linked = project(t);
  mkdirSync(join(linked.cwd, '.agents/factory'), { recursive: true });
  linked.put('.agents/factory/workflows/demo.json', w('apply'));
  const outside = project(t).cwd;
  for (const kind of ['running', 'holds']) symlinkSync(outside, join(linked.cwd, '.agents/factory', kind));
  assert.throws(() => markRunning(linked.cwd, 'demo', 'verify'), /symbolic links/);
  assert.throws(() => holdFactory(linked.cwd, 'demo', 'pause'), /symbolic links/);
  assert.deepEqual(readdirSync(outside), []);
  // A record reached through a symbolic link is never trusted or rewritten, even when it claims to be closed.
  writeFileSync(join(outside, 'demo.json'), JSON.stringify({ pid: 1, host: hostname(), done: true }));
  assert.deepEqual(callInfo(linked.cwd, 'demo'), { state: 'unknown', open: true, pid: null, mine: false });
  assert.throws(() => closeStale(linked.cwd, 'demo'), /symbolic links/);
  assert.deepEqual(readdirSync(outside), ['demo.json']);
});

test('a zombie process is never proof of a running call', { skip: !proof && 'needs /proc' }, t => {
  const { cwd, put } = project(t);
  // The background child exits only after its parent has become a sleep that never reaps it:
  // a child that exits earlier is reaped by the shell and leaves no zombie.
  spawnSync('sh', ['-c', "sh -c '(until grep -q sleep /proc/$$/comm; do sleep 0.01; done) & echo $! > zombie.pid; exec sleep 5' >/dev/null 2>&1 &"], { cwd });
  const state = pid => {
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2)[0];
  };
  let pid;
  for (let i = 0; i < 300 && !(pid && state(pid) === 'Z'); i++) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    if (existsSync(join(cwd, 'zombie.pid'))) pid = Number(readFileSync(join(cwd, 'zombie.pid'), 'utf8')) || undefined;
  }
  assert.equal(state(pid), 'Z');
  put(MARK, { pid, host: hostname(), proc: identity(pid) });
  assert.deepEqual([callState(cwd, 'demo'), callInfo(cwd, 'demo').open], ['orphaned', true]);
  put('.agents/factory/workflows/demo.json', w('verifying'));
  assert.equal(factoryStatus(cwd, 'demo').running, 'unknown');
});

test('the operator line survives state that cannot be read at all', { skip: process.getuid?.() === 0 && 'root ignores permissions' }, t => {
  const { cwd } = project(t);
  mkdirSync(join(cwd, '.agents'));
  chmodSync(join(cwd, '.agents'), 0);
  try {
    assert.throws(() => factoryStatus(cwd, 'demo'), { code: 'EACCES' });
    const shown = operatorFor(cwd, 'demo');
    assert.equal(shown.running, 'unknown');
    assert.equal(shown.line, 'Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown'
      + ' | action required: Inspect unreadable Factory state for demo under .agents/factory/');
    assert.equal(blockedRun(cwd, 'demo', P).operator.line, shown.line);
  } finally {
    chmodSync(join(cwd, '.agents'), 0o700);
  }
});

const evidence = { change: 'demo', key: 'a'.repeat(16), evidenceId: 'b'.repeat(64), scope: 'full', reused: true };
const fullReport = () => ({ change: 'demo', checks: [{ status: 'PASS', ...evidence }] });

function flow(t, patch = {}) {
  const { cwd, put } = project(t);
  put('ticket.json', { ticket: 'PRIVATE-7', files: 4, quick: false, local: true, knownCheck: true, highRisk: false, ...patch });
  const tasks = text => put('openspec/changes/demo/tasks.md', text);
  tasks('- [ ] 1.1 implement');
  const dir = join(cwd, 'openspec/changes/demo');
  mkdirSync(join(dir, 'specs/demo'), { recursive: true });
  for (const file of ['design', 'proposal', 'apply-notes', 'specs/demo/spec']) writeFileSync(join(dir, file + '.md'), file);
  writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE');
  const record = { digest: readPlan(dir).digest, startedAt: 1, attempts: 0, planDrift: false, evidence };
  const seen = [];
  const deps = {
    cwd, commandPrefix: P, report: fullReport,
    execute: ([action]) => {
      if (action === 'verify') {
        seen.push({ ...factoryStatus(cwd, 'demo'), saved: state().phase });
        if (deps.crash) throw Error('interrupted');
        record.attempts++;
        record.passed = true;
      }
      put('.agents/factory/demo.json', record);
      return record;
    },
  };
  const invoke = (action, ...args) => workflow([action, 'demo', ...args], deps);
  const file = join(cwd, '.agents/factory/workflows/demo.json');
  const state = () => JSON.parse(readFileSync(file, 'utf8'));
  return { cwd, put, tasks, deps, invoke, seen, state, file, intake: () => invoke('intake', join(cwd, 'ticket.json')) };
}

test('every workflow command output ends with the operator status of the saved state', t => {
  const f = flow(t);
  const preview = f.invoke('triage', join(f.cwd, 'ticket.json'));
  assert.equal(preview.operator.phase, 'none');
  assert.ok(!existsSync(join(f.cwd, '.agents')));
  const first = f.intake();
  assert.deepEqual([first.phase, first.next, first.operator.phase, first.operator.operatorAction, first.operator.running],
    ['proposal', '/opsx:propose demo', 'proposal', PROPOSAL, false]);
  assert.equal(first.operator.line, renderOperator('demo', first.operator));
  assert.deepEqual(Object.keys(first).slice(0, 7), ['tier', 'reason', 'attempts', 'budget', 'phase', 'next', 'failed']);
  assert.equal(f.invoke('start').operator.operatorAction, APPLY);
  const verified = f.invoke('verify');
  assert.deepEqual([verified.phase, verified.operator.running, verified.operator.finished], ['verified', false, 'verify (passed)']);
  assert.equal(verified.operator.operatorAction, 'Complete the remaining tasks, then ' + RESUME);
  assert.deepEqual([f.seen[0].running, f.seen[0].phase, f.seen[0].required, f.seen[0].saved],
    proof ? [true, 'verifying', false, 'verifying'] : ['unknown', 'verifying', true, 'verifying']);
  assert.equal(callState(f.cwd, 'demo'), 'gone');
  f.tasks('- [x] 1.1 implement');
  const done = f.invoke('resume');
  assert.deepEqual([done.phase, done.operator.operatorAction], ['human-pr', 'Human PR review. Factory has nothing left to run for demo']);
  for (const output of [preview, first, verified, done]) assert.doesNotMatch(JSON.stringify(output.operator), /PRIVATE/);
  assert.deepEqual(Object.keys(f.state()).sort(), ['attempts', 'budget', 'identity', 'phase', 'reason', 'run', 'success', 'tier', 'triage']);
  const script = flow(t);
  delete script.deps.commandPrefix;
  assert.deepEqual([script.intake().next, script.invoke('start').operator.operatorAction],
    ['/opsx:propose demo', '/opsx:apply demo leaving the last task unchecked, then node scripts/factory-workflow.mjs verify demo']);
  holdFactory(script.cwd, 'demo', 'pause');
  assert.throws(() => script.invoke('verify'), { message: 'Operator pause is active; node scripts/factory-workflow.mjs resume demo lifts it' });
});

test('an interrupted verification and every inspect reason name the next command', t => {
  const f = flow(t);
  f.intake();
  f.invoke('start');
  f.deps.crash = true;
  assert.throws(() => f.invoke('verify'), /interrupted/);
  const status = factoryStatus(f.cwd, 'demo');
  assert.deepEqual([status.running, status.phase, status.finished], [false, 'verifying', 'verify (interrupted, attempt spent)']);
  assert.equal(f.state().attempts, 1);
  rmSync(join(f.cwd, '.agents/factory/running'), { recursive: true });
  assert.equal(factoryStatus(f.cwd, 'demo').running, 'unknown');
  const inspect = f.invoke('resume');
  assert.deepEqual([inspect.phase, inspect.failed, inspect.operator.running], ['inspect', true, false]);
  assert.equal(inspect.next, 'Inspect interrupted verification before another explicit ' + P + 'verify demo');
  assert.equal(inspect.operator.operatorAction, 'Inspect the interrupted verification with ' + REPORT + ', then ' + P + 'verify demo');
  assert.equal(factoryStatus(f.cwd, 'demo').operatorAction, RESUME + ' states the exact reason');
  assert.throws(() => f.invoke('verify'), /interrupted/);
  const spent = f.invoke('resume');
  assert.equal(spent.phase, 'exhausted');
  assert.match(spent.operator.operatorAction, /^Terminal: the verification budget is spent and the last verification was interrupted, so Factory launches nothing more for demo\./);
  const g = flow(t);
  g.intake();
  g.invoke('start');
  g.put(MARK, { pid: 1, host: hostname() + '-other', command: 'verify' });
  const untouched = readFileSync(g.file, 'utf8');
  assert.throws(() => g.invoke('verify'), /unclosed Factory call record exists for demo/);
  assert.deepEqual([readFileSync(g.file, 'utf8'), g.seen.length], [untouched, 0]);
  assert.deepEqual([g.invoke('resume').phase, callState(g.cwd, 'demo')], ['apply', 'gone']);
  g.tasks('no checkboxes');
  assert.equal(g.invoke('resume').operator.operatorAction, 'Leave one task unchecked in openspec/changes/demo/tasks.md, then ' + P + 'verify demo');
  g.tasks('- [ ] 1.1 implement');
  g.invoke('verify');
  g.tasks('no checkboxes');
  assert.equal(g.invoke('resume').operator.operatorAction, 'Restore checkbox tasks in openspec/changes/demo/tasks.md, then ' + RESUME);
  g.put('.agents/factory/demo.json', { digest: 'other', startedAt: 2, attempts: 0 });
  assert.equal(g.invoke('resume').operator.operatorAction, 'Check the reviewed plan, then ' + P + 'start demo');
});

test('pause and stop block launches without spending, and resume lifts them once', t => {
  for (const kind of ['pause', 'stop']) {
    const f = flow(t);
    assert.throws(() => holdFactory(f.cwd, 'demo', kind), /Run intake first/);
    f.intake();
    f.invoke('start');
    const held = holdFactory(f.cwd, 'demo', kind);
    assert.equal(held.hold, kind);
    assert.match(held.inFlight, /^No Factory call is in flight/);
    assert.equal(held.operator.operatorAction, HOLD(kind));
    const before = readFileSync(f.file, 'utf8');
    for (const action of ['start', 'verify']) {
      assert.throws(() => f.invoke(action), { message: 'Operator ' + kind + ' is active; ' + RESUME + ' lifts it' });
    }
    assert.equal(readFileSync(f.file, 'utf8'), before);
    assert.equal(f.seen.length, 0);
    assert.equal(f.intake().operator.operatorAction, HOLD(kind));
    assert.equal(statusReport(f.cwd, 'demo').hold, kind);
    const resumed = f.invoke('resume');
    assert.deepEqual([resumed.phase, resumed.attempts, resumed.operator.operatorAction], ['apply', 0, APPLY]);
    assert.equal(readHold(f.cwd, 'demo'), null);
    assert.equal(f.invoke('verify').phase, 'verified');
    assert.equal(f.invoke('resume').attempts, 1);
    assert.equal(f.seen.length, 1);
  }
  const f = flow(t);
  f.put('.agents/factory/holds/demo.json', '{');
  assert.equal(readHold(f.cwd, 'demo'), 'pause');
  clearHold(f.cwd, 'demo');
  clearHold(f.cwd, 'demo');
  assert.equal(readHold(f.cwd, 'demo'), null);
  assert.throws(() => holdFactory(f.cwd, 'demo', 'kill'), /Invalid hold/);
});

test('a live call is never rewritten: commands refuse, keep the hold and say when to retry', { skip: !proof && 'needs /proc' }, t => {
  const f = flow(t);
  f.intake();
  f.invoke('start');
  f.put('.agents/factory/workflows/demo.json', { ...f.state(), attempts: 1, reservation: 0, phase: 'verifying' });
  const other = sleeper(3000);
  f.put(MARK, other.mark);
  const held = holdFactory(f.cwd, 'demo', 'pause');
  assert.match(held.inFlight, /^The in-flight call cannot be interrupted by Factory/);
  assert.deepEqual([held.operator.running, held.operator.required], [true, false]);
  assert.match(held.operator.operatorAction, new RegExp('^none: the in-flight call \\(pid ' + other.pid + '\\) .*; then operator pause blocks the next launch until '));
  const before = [readFileSync(f.file, 'utf8'), readFileSync(join(f.cwd, MARK), 'utf8')];
  for (const action of ['resume', 'start', 'verify', 'intake']) {
    assert.throws(() => (action === 'intake' ? f.intake() : f.invoke(action)), {
      message: 'A Factory call for demo is running (pid ' + other.pid + '). Factory cannot interrupt it; it will finish and record its own result.'
        + ' Nothing was changed. Retry when ' + WATCH + ' ends',
    }, action);
  }
  assert.deepEqual([readFileSync(f.file, 'utf8'), readFileSync(join(f.cwd, MARK), 'utf8')], before);
  assert.equal(readHold(f.cwd, 'demo'), 'pause');
  assert.equal(f.seen.length, 0);
  assert.equal(f.invoke('triage', join(f.cwd, 'ticket.json')).operator.running, true);
  f.put(MARK, { ...other.mark, proc: 'boot:1' });
  const orphan = factoryStatus(f.cwd, 'demo');
  assert.deepEqual([orphan.running, orphan.phase], ['unknown', 'verifying']);
  assert.match(orphan.operatorAction, /its check process may still be running\. When none is left, .* resume demo closes the stale record$/);
  assert.throws(() => f.invoke('verify'), /Operator pause is active/);
  const resumed = f.invoke('resume');
  assert.deepEqual([resumed.phase, resumed.operator.running, callState(f.cwd, 'demo'), readHold(f.cwd, 'demo')], ['inspect', false, 'gone', null]);
  assert.equal(JSON.parse(readFileSync(join(f.cwd, MARK), 'utf8')).closedBy, 'resume');
});

function agents(t, behavior = '') {
  const f = flow(t);
  f.intake();
  f.put('limits.json', { repairs: 1 });
  const adapter = join(f.cwd, 'adapter.mjs');
  f.put('adapter.mjs', `${statusReply.adapter}
    import fs from 'node:fs';
    const req = JSON.parse(fs.readFileSync(0, 'utf8'));
    fs.appendFileSync('calls', JSON.stringify(req) + '\\n');
    const reply = { agent: req.role, summary: 'PRIVATE ' + req.role, tokens: 3, costMicros: 5 };
    if (req.role === 'Reviewer') reply.verdict = 'APPROVE';
    const hold = kind => {
      fs.mkdirSync('.agents/factory/holds', { recursive: true });
      fs.writeFileSync('.agents/factory/holds/demo.json', JSON.stringify({ kind, at: 1 }));
    };
    ${behavior}
    console.log(JSON.stringify(reply));
  `);
  const start = () => {
    if (f.deps.block) return { phase: 'proposal', failed: true };
    f.put('.agents/factory/workflows/demo.json', { ...f.state(), phase: 'apply', run: { digest: 'approved', startedAt: 1 } });
    return { phase: 'apply' };
  };
  const plan = { errors: [] };
  const checkPlan = () => ({ status: plan.errors.length ? 1 : 0, stdout: JSON.stringify({ pass: !plan.errors.length, errors: plan.errors }) });
  const argv = ['run', 'demo', adapter, join(f.cwd, 'limits.json')];
  const run = () => runAgents(argv, { cwd: f.cwd, start, checkPlan, commandPrefix: P });
  const calls = () => readFileSync(join(f.cwd, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const saved = () => JSON.parse(readFileSync(join(f.cwd, '.agents/factory/agents/demo.json'), 'utf8'));
  return { ...f, run, calls, plan, saved, argv, start, checkPlan };
}

test('agent run output carries the operator status on success, refusal and block', t => {
  const f = agents(t);
  const planned = f.run();
  assert.deepEqual([planned.phase, planned.operator.phase, planned.operator.operatorAction, planned.operator.running],
    ['review', 'agents:review', '/opsx:review demo, then ' + RUN, false]);
  assert.deepEqual(Object.keys(planned), ['phase', 'usage', 'byRole', 'next', 'operator']);
  const done = f.run();
  assert.deepEqual([done.phase, done.next, done.operator.operatorAction], ['verify', P + 'verify demo', P + 'verify demo']);
  assert.equal(done.operator.finished, 'Reviewer (APPROVE)');
  assert.equal(callState(f.cwd, 'demo'), 'gone');
  assert.doesNotMatch(JSON.stringify([planned, done]), /PRIVATE/);
  assert.deepEqual(f.run(), done);
  assert.deepEqual(f.calls().map(call => call.role), ['Architect', 'Implementer', 'Reviewer']);
  assert.match(runAgents(f.argv, { cwd: f.cwd, start: f.start, checkPlan: f.checkPlan }).next, /^node scripts\/factory-workflow\.mjs verify demo$/);
  const g = agents(t);
  g.run();
  g.deps.block = true;
  const blocked = g.run();
  assert.deepEqual([blocked.phase, blocked.operator.phase, blocked.operator.operatorAction],
    ['blocked', 'agents:review', 'Check reviewed workflow start, then ' + RUN]);
  assert.equal(statusReport(g.cwd, 'demo').operator.operatorAction, '/opsx:review demo, then ' + RUN);
  const refused = blockedRun(g.cwd, 'demo', P);
  assert.deepEqual([refused.phase, refused.usage, refused.byRole, refused.next, refused.operator.line],
    ['blocked', null, null, 'Check intake, adapter, limits and checkpoint', factoryStatus(g.cwd, 'demo').line]);
  assert.match(blockedRun(g.cwd, '../x').operator.line, /^Factory \(invalid name\): /);
  const { cwd } = project(t);
  assert.throws(() => runAgents(['run', 'demo', '/x.mjs', '/l.json'], { cwd }));
  assert.throws(() => runAgents(['run', '../x', '/x.mjs', '/l.json'], { cwd }));
  assert.deepEqual(readdirSync(cwd), []);
  g.deps.block = false;
  // An unclosed record left at a phase that is not in flight: the refusal and the line both name resume.
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  for (const mark of [{ pid: dead, host: hostname(), proc: 'boot:1' }, { pid: dead, host: hostname() + '-other' }]) {
    g.put(MARK, mark);
    const stale = g.run();
    assert.deepEqual([stale.phase, stale.usage, stale.byRole], ['blocked', null, null], JSON.stringify(mark));
    assert.equal(stale.next, 'An unclosed Factory call record exists for demo and nothing proves that call has ended. Nothing was changed.'
      + ' If no Factory command for it is running, ' + STALE);
    assert.equal(stale.operator.line, 'Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: agents:review'
      + ' | finished: Architect planning (Tier 1 passed) | action required: ' + UNCLOSED(' (pid ' + dead + ')'));
    assert.equal(blockedRun(g.cwd, 'demo', P).operator.line, stale.operator.line);
    assert.deepEqual([JSON.parse(readFileSync(join(g.cwd, MARK), 'utf8')), g.calls().length], [mark, 1]);
  }
  if (proof) {
    const other = sleeper(3000);
    g.put(MARK, other.mark);
    const busy = g.run();
    assert.deepEqual([busy.phase, busy.usage], ['blocked', null]);
    assert.match(busy.next, /^A Factory call for demo is running \(pid \d+\)\. Factory cannot interrupt it/);
    assert.equal(busy.operator.line, factoryStatus(g.cwd, 'demo').line);
    assert.equal(g.calls().length, 1);
    assert.match(blockedRun(g.cwd, 'demo', P).operator.line, /^Factory demo: RUNNING /);
  }
});

test('a hold recorded during a role call lets it finish and resume never repeats it', t => {
  const f = agents(t, "if (req.role === 'Implementer') hold('pause');");
  f.run();
  const held = f.run();
  assert.deepEqual([held.phase, held.byRole.Implementer.attempts, held.byRole.Reviewer.attempts, f.saved().phase], ['held', 1, 0, 'Reviewer']);
  assert.equal(held.next, 'Lift the operator hold with ' + RESUME);
  assert.equal(held.operator.operatorAction, HOLD('pause'));
  assert.deepEqual([held.operator.running, held.operator.phase, held.operator.finished], [false, 'agents:Reviewer', 'Implementer']);
  assert.deepEqual(f.run().byRole, held.byRole);
  assert.deepEqual(f.calls().map(call => call.role), ['Architect', 'Implementer']);
  f.invoke('resume');
  const done = f.run();
  assert.deepEqual([done.phase, done.byRole.Implementer.attempts, done.byRole.Reviewer.attempts], ['verify', 1, 1]);
  assert.deepEqual(f.calls().map(call => call.role), ['Architect', 'Implementer', 'Reviewer']);
  const fresh = agents(t);
  holdFactory(fresh.cwd, 'demo', 'stop');
  assert.equal(fresh.run().phase, 'held');
  assert.ok(!existsSync(join(fresh.cwd, 'calls')));
  const reviewed = agents(t);
  reviewed.run();
  holdFactory(reviewed.cwd, 'demo', 'stop');
  assert.deepEqual([reviewed.run().phase, reviewed.saved().phase, reviewed.calls().length], ['held', 'review', 1]);
});

test('a hold during plan repair stops the next Architect call and keeps the repair resumable', t => {
  const f = agents(t, "if (req.role === 'Architect' && req.previous === null) hold('stop');");
  f.plan.errors = ['tasks.md:1 fix'];
  const held = f.run();
  assert.deepEqual([held.phase, held.byRole.Architect.attempts, held.usage.tokens], ['held', 1, 3]);
  assert.deepEqual([f.saved().phase, f.saved().reserved, f.saved().planningRepairs, f.calls().length], ['planning', undefined, 0, 1]);
  assert.deepEqual([held.operator.phase, held.operator.finished, held.operator.operatorAction],
    ['agents:planning', 'Architect call (Tier 1 failed, repair pending)', HOLD('stop')]);
  assert.equal(f.run().phase, 'held');
  assert.equal(f.calls().length, 1);
  assert.equal(statusReport(f.cwd, 'demo').operator.running, false);
  f.invoke('resume');
  assert.equal(factoryStatus(f.cwd, 'demo').operatorAction, RUN);
  f.plan.errors = ['tasks.md:2 again'];
  const blocked = f.run();
  assert.deepEqual([blocked.phase, blocked.byRole.Architect.attempts, f.saved().planningRepairs], ['planning-blocked', 3, 2]);
  assert.deepEqual(f.calls().map(call => call.previous), [null, 'tasks.md:2 again', 'tasks.md:2 again']);
  assert.doesNotMatch(JSON.stringify(f.saved()), /tasks\.md/);
  const g = agents(t, "if (req.role === 'Architect') hold('pause');");
  g.plan.errors = ['tasks.md:1 fix'];
  g.run();
  g.invoke('resume');
  g.plan.errors = [];
  const green = g.run();
  assert.deepEqual([green.phase, green.byRole.Architect.attempts, g.calls().length, g.saved().previous],
    ['review', 1, 1, 'Planning check passed after an operator hold']);
  const h = agents(t, "if (req.role === 'Architect') hold('pause');");
  h.plan.errors = ['tasks.md:1 fix'];
  h.run();
  h.invoke('resume');
  h.put('.agents/factory/agents/demo.json', { ...h.saved(), planningRepairs: 2, byRole: { ...h.saved().byRole, Architect: { attempts: 3, tokens: 3, costMicros: 5 } } });
  assert.throws(h.run, /Invalid planning checkpoint/);
  h.put('.agents/factory/agents/demo.json', { ...h.saved(), planningRepairs: 0, byRole: { ...h.saved().byRole, Architect: { attempts: 1, tokens: 3, costMicros: 5 } },
    implementer: 'x' });
  assert.throws(h.run, /Invalid planning checkpoint/);
  assert.equal(callState(h.cwd, 'demo'), 'gone', 'a run that throws still closes its own call record');
});

const entry = join(root, 'bin/agent-orchestrator.js');

test('status, watch, pause, stop and run work from the command line and always end with the line', t => {
  const { cwd, put } = project(t);
  const cli = (...args) => spawnSync(process.execPath, [entry, 'factory', ...args], { cwd, encoding: 'utf8', timeout: 30000 });
  const last = result => result.stderr.trimEnd().split('\n').pop();
  const NONE = 'Factory demo: STOPPED (nothing is running) | phase: none | finished: nothing yet | action required: ' + P + 'intake demo FILE.json';
  const none = cli('status', 'demo');
  assert.deepEqual([none.status, none.stderr, none.stdout], [0, '', NONE + '\n']);
  for (const args of [['status', '../x'], ['watch', '../x'], ['pause', '../x'], ['start', '../x'], ['run', '../x', '--adapter', 'a.mjs', '--limits', 'l.json']]) {
    const refused = cli(...args);
    assert.equal(refused.status, 1, args.join(' '));
    assert.match(last(refused), /^Factory \(invalid name\): UNKNOWN /, args.join(' '));
  }
  for (const args of [['status', 'demo', 'extra'], ['verify', 'demo', 'extra'], ['run', 'demo'], ['pause']]) {
    const usage = cli(...args);
    assert.equal(usage.status, 1, args.join(' '));
    assert.equal(last(usage), usageLine(), args.join(' '));
  }
  assert.doesNotMatch(cli('report', 'demo', '--other').stderr, /Factory \(/);
  assert.doesNotMatch(spawnSync(process.execPath, [entry, 'hooks', 'report'], { cwd, encoding: 'utf8' }).stderr, /Factory \(/);
  for (const args of [['watch', 'demo', '--interval', '0'], ['pause', 'demo'], ['stop', 'demo'], ['resume', 'demo']]) {
    const refused = cli(...args);
    assert.equal(refused.status, 1, args.join(' '));
    assert.equal(last(refused), NONE, args.join(' '));
  }
  const missing = cli('run', 'demo', '--adapter', 'missing.mjs', '--limits', 'missing.json');
  assert.equal(missing.status, 1);
  assert.deepEqual(JSON.parse(missing.stdout), { phase: 'blocked', usage: null, byRole: null, next: 'Check intake, adapter, limits and checkpoint',
    operator: JSON.parse(cli('status', 'demo', '--json').stdout).operator });
  assert.equal(missing.stderr, NONE + '\n');
  assert.deepEqual(readdirSync(cwd), []);
  put('.agents/factory/workflows/demo.json', w('verifying'));
  const unknown = cli('status', 'demo');
  assert.deepEqual([unknown.status, unknown.stdout.startsWith('Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: verifying ')], [0, true]);
  if (proof) {
    const other = sleeper(3000);
    put(MARK, other.mark);
    const json = JSON.parse(cli('status', 'demo', '--json').stdout);
    assert.deepEqual([json.operator.running, json.workflow.phase, json.hold], [true, 'verifying', null]);
    assert.equal(cli('watch', 'demo', '--interval', '0.1', '--timeout', '0.3').status, 1);
    const watched = cli('watch', 'demo', '--interval', '0.1');
    assert.equal(watched.status, 0);
    const lines = watched.stdout.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^Factory demo: RUNNING \| phase: verifying /);
    assert.match(lines[1], /^Factory demo: UNKNOWN \(cannot tell whether a call is running\) \| phase: verifying .* its check process may still be running/);
    assert.doesNotMatch(watched.stdout + json.operator.line, /PRIVATE/);
  }
  put(MARK, { pid: 1, host: hostname(), done: true });
  const unprepared = cli('pause', 'demo');
  assert.equal(unprepared.status, 1);
  assert.match(last(unprepared), /^Factory demo: /);
  assert.ok(!existsSync(join(cwd, '.agents/factory/holds')), 'no hold is saved before Git ignores the private store');
  spawnSync('git', ['init', '-q'], { cwd });
  const stopped = cli('stop', 'demo');
  assert.equal(stopped.status, 0);
  assert.equal(JSON.parse(stopped.stdout).hold, 'stop');
  assert.equal(stopped.stderr, JSON.parse(stopped.stdout).operator.line + '\n');
  assert.match(stopped.stderr, /Operator stop is active \(pause and stop differ only in this label\): npx agent-orchestrator-kit factory resume demo lifts it\n$/);
  assert.equal(JSON.parse(cli('pause', 'demo').stdout).operator.operatorAction, HOLD('pause'));
  put('ticket.json', { ticket: 'PRIVATE-9', files: 4, quick: false, local: true, knownCheck: true, highRisk: false });
  const intake = cli('intake', 'other', 'ticket.json');
  assert.equal(intake.status, 0);
  assert.equal(intake.stderr, JSON.parse(intake.stdout).operator.line + '\n');
  assert.match(intake.stderr, /^Factory other: STOPPED \(nothing is running\) \| phase: proposal \| finished: intake \| action required: \/opsx:propose other, then /);
  put('broken.json', '{"ticket": "PRIVATE-9" "files"}');
  const broken = cli('intake', 'third', 'broken.json');
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /^Invalid Factory JSON\nFactory third: STOPPED \(nothing is running\) \| phase: none [^\n]*\n$/);
  assert.doesNotMatch(broken.stdout + broken.stderr, /PRIVATE/);
  put('adapter.mjs', statusReply.adapter + "console.log(JSON.stringify({ agent: 'planner', summary: 'PRIVATE plan', tokens: 1, costMicros: 1 }))");
  put('limits.json', { repairs: 1 });
  cli('pause', 'other');
  const held = cli('run', 'other', '--adapter', 'adapter.mjs', '--limits', 'limits.json');
  assert.deepEqual([held.status, JSON.parse(held.stdout).phase], [1, 'held']);
  assert.equal(held.stderr, JSON.parse(held.stdout).operator.line + '\n');
  assert.match(held.stderr, /^Factory other: STOPPED .* Operator pause is active /);
  // A stale call record at a resumable phase: status, the refused run and its line all name resume, and resume closes it.
  put('.agents/factory/agents/other.json', a('review'));
  const OTHER = '.agents/factory/running/other.json';
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  for (const mark of [{ pid: dead, host: hostname(), proc: 'boot:1' }, { pid: dead, host: hostname() + '-other' }]) {
    put(OTHER, mark);
    const shown = cli('status', 'other');
    assert.deepEqual([shown.status, shown.stderr], [0, ''], JSON.stringify(mark));
    assert.match(shown.stdout, new RegExp('^Factory other: UNKNOWN \\(cannot tell whether a call is running\\) \\| phase: agents:review \\| .*'
      + ' An unclosed Factory call record \\(pid ' + dead + '\\) blocks run and verify for other, .* if none is, '
      + 'npx agent-orchestrator-kit factory resume other closes the stale record and names the next step\n$'));
    const stale = cli('run', 'other', '--adapter', 'adapter.mjs', '--limits', 'limits.json');
    assert.equal(stale.status, 1);
    assert.equal(JSON.parse(stale.stdout).next, 'An unclosed Factory call record exists for other and nothing proves that call has ended.'
      + ' Nothing was changed. If no Factory command for it is running, npx agent-orchestrator-kit factory resume other closes the stale record');
    assert.equal(stale.stderr, shown.stdout);
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, OTHER), 'utf8')), mark);
    const resumed = cli('resume', 'other');
    assert.equal(resumed.status, 0);
    assert.match(resumed.stderr, /^Factory other: STOPPED \(nothing is running\) \| phase: agents:review \| .* \/opsx:review other, then /);
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, OTHER), 'utf8')), { ...mark, done: true, closedBy: 'resume' });
    assert.equal(cli('status', 'other').stdout, resumed.stderr);
  }
  const refused = cli('start', 'demo');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^Operator pause is active; npx agent-orchestrator-kit factory resume demo lifts it\nFactory demo: STOPPED [^\n]*\n$/);
});

test('direct scripts end every exit path with an operator line that names a runnable command', t => {
  const { cwd, put } = project(t);
  put('ticket.json', { ticket: 'PRIVATE-9', files: 4, quick: false, local: true, knownCheck: true, highRisk: false });
  const name = 'zz-status-test-' + process.pid;
  const script = (file, ...args) => spawnSync(process.execPath, [join(root, 'scripts', file), ...args], { cwd, encoding: 'utf8', timeout: 30000 });
  const NONE = 'Factory ' + name + ': STOPPED (nothing is running) | phase: none | finished: nothing yet | action required: node scripts/factory-workflow.mjs intake '
    + name + ' FILE.json\n';
  const preview = script('factory-workflow.mjs', 'triage', name, join(cwd, 'ticket.json'));
  assert.deepEqual([preview.status, preview.stderr, JSON.parse(preview.stdout).operator.line + '\n'], [0, NONE, NONE]);
  const refused = script('factory-workflow.mjs', 'resume', name);
  assert.deepEqual([refused.status, refused.stdout, refused.stderr], [1, '', 'Run intake first\n' + NONE]);
  assert.match(script('factory-workflow.mjs', 'resume', '../x').stderr, /^Invalid name\nFactory \(invalid name\): UNKNOWN [^\n]*\n$/);
  assert.match(script('factory-workflow.mjs').stderr, /\nFactory \(invalid name\): UNKNOWN [^\n]*\n$/);
  const blocked = script('factory-agents.mjs', 'run', name, join(cwd, 'adapter.mjs'), join(cwd, 'limits.json'));
  assert.equal(blocked.status, 1);
  assert.deepEqual(Object.keys(JSON.parse(blocked.stdout)), ['phase', 'usage', 'byRole', 'next', 'operator']);
  assert.deepEqual([JSON.parse(blocked.stdout).phase, blocked.stderr], ['blocked', NONE]);
  assert.equal(JSON.parse(blocked.stdout).next, 'Check intake, adapter, limits and checkpoint');
  assert.match(script('factory-agents.mjs').stderr, /^Factory \(invalid name\): UNKNOWN [^\n]*\n$/);
  assert.ok(!existsSync(join(root, '.agents/factory/workflows', name + '.json')));
  assert.ok(!existsSync(join(root, '.agents/factory/running', name + '.json')));
});

test('a verify call record stays open until its result is saved and is closed on every exit', t => {
  const observed = (f, checks) => {
    const during = [];
    f.intake();
    f.invoke('start');
    f.deps.report = () => {
      during.push({ ...factoryStatus(f.cwd, 'demo'), open: callInfo(f.cwd, 'demo').open, saved: f.state().phase });
      return checks();
    };
    return during;
  };
  // Between the end of the check and the saved result the call is still in flight, never "interrupted".
  const inFlight = during => {
    assert.equal(during.length, 1);
    assert.deepEqual([during[0].saved, during[0].open, during[0].running, during[0].finished],
      ['verifying', true, proof ? true : 'unknown', 'apply']);
  };
  const f = flow(t);
  const passed = observed(f, fullReport);
  const verified = f.invoke('verify');
  inFlight(passed);
  assert.deepEqual([verified.phase, verified.operator.running, verified.operator.finished, f.state().phase, callInfo(f.cwd, 'demo').open],
    ['verified', false, 'verify (passed)', 'verified', false]);
  const g = flow(t);
  const failing = observed(g, () => ({ change: 'demo', checks: [{ status: 'FAIL', ...evidence }] }));
  const failed = g.invoke('verify');
  inFlight(failing);
  assert.deepEqual([failed.phase, failed.operator.running, failed.operator.finished, g.state().phase, callState(g.cwd, 'demo')],
    ['failed', false, 'verify (failed)', 'failed', 'gone']);
  const h = flow(t);
  const thrown = observed(h, () => { throw Error('report failed'); });
  assert.throws(() => h.invoke('verify'), /report failed/);
  inFlight(thrown);
  const left = factoryStatus(h.cwd, 'demo');
  assert.deepEqual([callState(h.cwd, 'demo'), h.state().phase, left.running, left.finished],
    ['gone', 'verifying', false, 'verify (interrupted, attempt spent)']);
});

const kit = (cwd, ...args) => spawnSync(process.execPath, [entry, 'factory', ...args], { cwd, encoding: 'utf8', timeout: 30000 });
const UNREADABLE = 'Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown'
  + ' | action required: Inspect unreadable Factory state for demo under .agents/factory/\n';

function uninspectable(cwd) {
  const shown = kit(cwd, 'status', 'demo');
  assert.deepEqual([shown.status, shown.stderr, shown.stdout], [0, '', UNREADABLE]);
  const json = kit(cwd, 'status', 'demo', '--json');
  assert.deepEqual([json.status, json.stderr], [0, '']);
  assert.deepEqual(JSON.parse(json.stdout), { name: 'demo', workflow: 'unreadable', agents: null, hold: null,
    operator: { running: 'unknown', phase: 'unknown', finished: null, operatorAction: 'Inspect unreadable Factory state for demo under .agents/factory/',
      required: true, line: UNREADABLE.trimEnd() } });
  const watched = kit(cwd, 'watch', 'demo', '--interval', '0.1');
  assert.deepEqual([watched.status, watched.stderr, watched.stdout], [0, '', UNREADABLE]);
  const paused = kit(cwd, 'pause', 'demo');
  assert.deepEqual([paused.status, paused.stdout, paused.stderr],
    [1, '', 'Cannot inspect Factory state for demo under .agents/factory/\n' + UNREADABLE]);
  for (const output of [shown, json, watched, paused]) {
    assert.ok(!(output.stdout + output.stderr).includes(cwd), 'no absolute path');
    assert.doesNotMatch(output.stdout + output.stderr, /\n\s+at |node:fs|Run intake first/);
  }
}

test('status, watch and pause survive a state directory that is a regular file', t => {
  const { cwd, put } = project(t);
  put('.agents', 'not a directory');
  uninspectable(cwd);
  assert.throws(() => holdFactory(cwd, 'demo', 'pause'), { message: 'Cannot inspect Factory state for demo under .agents/factory/' });
  assert.equal(readFileSync(join(cwd, '.agents'), 'utf8'), 'not a directory');
});

test('status, watch and pause survive a state directory without permissions', { skip: process.getuid?.() === 0 && 'root ignores permissions' }, t => {
  const { cwd, put } = project(t);
  put('.agents/factory/workflows/demo.json', w('apply'));
  chmodSync(join(cwd, '.agents/factory'), 0);
  try {
    uninspectable(cwd);
  } finally {
    chmodSync(join(cwd, '.agents/factory'), 0o700);
  }
  assert.deepEqual(readdirSync(join(cwd, '.agents/factory')), ['workflows']);
});

const GENERIC = 'Check intake, adapter, limits and checkpoint';

test('a refused run names the fixed reason in the operator line', t => {
  const act = input => operatorStatus({ name: 'demo', refused: GENERIC, ...input }).operatorAction;
  assert.equal(act({}), P + 'intake demo FILE.json');
  for (const input of [{ workflow: w('proposal') }, { workflow: w('apply') }, { workflow: w('proposal'), agents: a('review') },
    { workflow: w('apply'), agents: a('review') }, { workflow: w('apply'), agents: a('Reviewer') }, { workflow: w('proposal'), agents: a('planning') }]) {
    assert.equal(act(input), GENERIC + ', then ' + RUN, JSON.stringify(input));
    assert.notEqual(operatorStatus({ name: 'demo', ...input }).operatorAction, act(input));
  }
  assert.equal(act({ workflow: w('proposal'), hold: 'stop' }), HOLD('stop'));
  // Where a run can launch nothing, the reason would only send the operator in a circle.
  for (const input of [{ workflow: w('verified') }, { workflow: w('quick', 'Quick') }, { workflow: w('apply'), agents: a('budget') },
    { workflow: w('apply'), agents: a('verify') }, { workflow: w('apply'), agents: a('review'), open: true }]) {
    assert.equal(act(input), operatorStatus({ name: 'demo', ...input }).operatorAction, JSON.stringify(input));
  }
  const f = agents(t);
  f.run();
  const refused = roles.refusedRun(f.cwd, 'demo', P);
  assert.deepEqual([refused.phase, refused.usage, refused.byRole, refused.next], ['blocked', null, null, GENERIC]);
  assert.equal(refused.operator.line, 'Factory demo: STOPPED (nothing is running) | phase: agents:review | finished: Architect planning (Tier 1 passed)'
    + ' | action required: ' + GENERIC + ', then ' + RUN);
  assert.match(roles.refusedRun(f.cwd, 'demo').operator.operatorAction, /, then node scripts\/factory-agents\.mjs run demo ADAPTER\.mjs LIMITS\.json /);
  assert.match(roles.refusedRun(f.cwd, '../x').operator.line, /^Factory \(invalid name\): /);
  for (const refusal of [blockedRun(f.cwd, 'demo'), blockedRun(f.cwd, 'demo', SCRIPT_PREFIX)]) {
    assert.equal(refusal.operator.operatorAction, '/opsx:review demo, then node scripts/factory-agents.mjs run demo ADAPTER.mjs LIMITS.json with the same adapter and limits');
  }
  const { cwd, put } = project(t);
  put('.agents/factory/workflows/demo.json', w('proposal'));
  put('limits.json', { repairs: 1 });
  put('adapter.txt', 'PRIVATE');
  const LINE = 'Factory demo: STOPPED (nothing is running) | phase: proposal | finished: intake | action required: ' + GENERIC + ', then ' + RUN + '\n';
  for (const args of [['--adapter', 'missing.mjs', '--limits', 'limits.json'], ['--adapter', 'adapter.txt', '--limits', 'limits.json'],
    ['--adapter', 'missing.mjs', '--limits', 'missing.json']]) {
    const run = kit(cwd, 'run', 'demo', ...args);
    assert.deepEqual([run.status, run.stderr, JSON.parse(run.stdout).next, JSON.parse(run.stdout).operator.line + '\n'], [1, LINE, GENERIC, LINE], args.join(' '));
    assert.doesNotMatch(run.stdout + run.stderr, /PRIVATE/);
  }
  put('.agents/factory/agents/demo.json', '{');
  assert.match(kit(cwd, 'run', 'demo', '--adapter', 'missing.mjs', '--limits', 'limits.json').stderr, /^Factory demo: UNKNOWN [^\n]*Inspect unreadable Factory state/);
});

test('a direct role run that throws repeats the fixed reason and never its diagnostic', t => {
  const { cwd, put } = project(t);
  // The direct script always works in its own checkout, so it runs from a private copy of the modules.
  for (const dir of ['scripts', 'bin']) cpSync(join(root, dir), join(cwd, dir), { recursive: true });
  put('package.json', { type: 'module' });
  put('.agents/factory/workflows/demo.json', w('proposal'));
  put('limits.json', { repairs: 1 });
  const run = spawnSync(process.execPath, [join(cwd, 'scripts/factory-agents.mjs'), 'run', 'demo', join(cwd, 'PRIVATE-missing.mjs'), join(cwd, 'limits.json')],
    { cwd, encoding: 'utf8', timeout: 30000 });
  assert.deepEqual([run.status, JSON.parse(run.stdout).next], [1, GENERIC]);
  assert.equal(run.stderr, 'Factory demo: STOPPED (nothing is running) | phase: proposal | finished: intake | action required: ' + GENERIC
    + ', then node scripts/factory-agents.mjs run demo ADAPTER.mjs LIMITS.json with the same adapter and limits\n');
  assert.doesNotMatch(run.stdout + run.stderr, /PRIVATE/);
});

const MANUAL = what => 'Remove ' + what + ' by hand: Factory never follows or replaces it. Then ' + K + 'factory status demo names the next step';
const BARRED = what => 'Factory demo: UNKNOWN (cannot tell whether a call is running) | phase: unknown | finished: unknown | action required: ' + MANUAL(what);

test('a symlinked hold directory is never read or cleared, and the line names the manual step', t => {
  const f = flow(t);
  f.intake();
  f.invoke('start');
  const outside = project(t).cwd;
  writeFileSync(join(outside, 'demo.json'), JSON.stringify({ kind: 'stop', at: 1 }));
  symlinkSync(outside, join(f.cwd, '.agents/factory/holds'));
  const before = readFileSync(f.file, 'utf8');
  assert.throws(() => readHold(f.cwd, 'demo'), { message: 'Factory state paths must not be symbolic links' });
  assert.throws(() => clearHold(f.cwd, 'demo'), { message: 'Factory state paths must not be symbolic links' });
  for (const action of ['resume', 'start', 'verify']) {
    assert.throws(() => f.invoke(action), { message: 'Factory state paths must not be symbolic links' }, action);
  }
  assert.deepEqual([readdirSync(outside), readFileSync(join(outside, 'demo.json'), 'utf8'), readFileSync(f.file, 'utf8'), f.seen.length],
    [['demo.json'], JSON.stringify({ kind: 'stop', at: 1 }), before, 0]);
  assert.equal(factoryStatus(f.cwd, 'demo').line, BARRED('the symbolic link .agents/factory/holds'));
  assert.equal(statusReport(f.cwd, 'demo').hold, null);
  spawnSync('git', ['init', '-q'], { cwd: f.cwd });
  const resumed = kit(f.cwd, 'resume', 'demo');
  assert.deepEqual([resumed.status, resumed.stdout, resumed.stderr],
    [1, '', 'Factory state paths must not be symbolic links\n' + BARRED('the symbolic link .agents/factory/holds') + '\n']);
  assert.deepEqual(readdirSync(outside), ['demo.json']);
});

test('a lock or record that is not a regular file is left alone and the line names the manual step', t => {
  const LOCK = MARK + '.lock';
  const NOT_FILE = path => ({ message: 'Factory state path ' + path + ' is not a regular file; remove it by hand' });
  const f = flow(t);
  f.intake();
  f.invoke('start');
  const outside = project(t).cwd;
  mkdirSync(join(f.cwd, '.agents/factory/running'));
  symlinkSync(join(outside, 'nowhere'), join(f.cwd, LOCK));
  assert.deepEqual(callInfo(f.cwd, 'demo'), { state: 'unknown', open: true, pid: null, mine: false });
  assert.equal(factoryStatus(f.cwd, 'demo').line, BARRED(LOCK + ' (not a regular file)'));
  assert.throws(() => markRunning(f.cwd, 'demo', 'verify'), NOT_FILE(LOCK));
  assert.throws(() => closeStale(f.cwd, 'demo'), NOT_FILE(LOCK));
  for (const action of ['verify', 'resume']) assert.throws(() => f.invoke(action), NOT_FILE(LOCK), action);
  assert.ok(lstatSync(join(f.cwd, LOCK)).isSymbolicLink());
  assert.deepEqual([readdirSync(outside), readdirSync(join(f.cwd, '.agents/factory/running')), f.seen.length], [[], ['demo.json.lock'], 0]);
  rmSync(join(f.cwd, LOCK));
  assert.equal(factoryStatus(f.cwd, 'demo').running, false);
  // A record path that is a directory cannot be closed by resume: no temporary file is left behind.
  mkdirSync(join(f.cwd, MARK));
  assert.equal(callInfo(f.cwd, 'demo').open, true);
  assert.equal(factoryStatus(f.cwd, 'demo').line, BARRED(MARK + ' (not a regular file)'));
  for (const action of ['verify', 'resume']) assert.throws(() => f.invoke(action), NOT_FILE(MARK), action);
  spawnSync('git', ['init', '-q'], { cwd: f.cwd });
  const resumed = kit(f.cwd, 'resume', 'demo');
  assert.deepEqual([resumed.status, resumed.stdout, resumed.stderr],
    [1, '', NOT_FILE(MARK).message + '\n' + BARRED(MARK + ' (not a regular file)') + '\n']);
  assert.ok(!resumed.stderr.includes(f.cwd));
  assert.deepEqual([readdirSync(join(f.cwd, '.agents/factory/running')), f.seen.length], [['demo.json'], 0]);
  rmSync(join(f.cwd, MARK), { recursive: true });
  mkdirSync(join(f.cwd, '.agents/factory/holds/demo.json'), { recursive: true });
  assert.equal(factoryStatus(f.cwd, 'demo').line, BARRED('.agents/factory/holds/demo.json (not a regular file)'));
  // The known loop: a symlinked running directory is named for removal instead of advising resume again.
  const g = flow(t);
  g.intake();
  g.invoke('start');
  symlinkSync(outside, join(g.cwd, '.agents/factory/running'));
  const line = BARRED('the symbolic link .agents/factory/running');
  assert.equal(factoryStatus(g.cwd, 'demo').line, line);
  assert.equal(factoryStatus(g.cwd, 'demo', { prefix: SCRIPT_PREFIX }).operatorAction,
    'Remove the symbolic link .agents/factory/running by hand: Factory never follows or replaces it. Then node bin/agent-orchestrator.js factory status demo names the next step');
  assert.doesNotMatch(line, /resume/);
  spawnSync('git', ['init', '-q'], { cwd: g.cwd });
  const again = kit(g.cwd, 'resume', 'demo');
  assert.deepEqual([again.status, again.stderr], [1, 'Factory state paths must not be symbolic links\n' + line + '\n']);
  assert.deepEqual(readdirSync(outside), []);
});

test('task budget status rejects damaged state without disclosing checkpoint data', t => {
  const { cwd, put } = project(t);
  const base = { tokens: 80, timeMs: 500, repairs: 1, verify: 3 };
  const executors = { Architect: 'adapter', Implementer: 'adapter', Reviewer: 'adapter' };
  put('input.json', {
    ticket: 'PRIVATE', files: 1, quick: false, local: true, knownCheck: true, highRisk: false,
    taskBudget: { profile: { executors, Standard: base, Strict: base }, global: base },
  });
  workflow(['intake', 'demo', 'input.json'], { cwd });
  const path = '.agents/factory/workflows/demo.json';
  const original = JSON.parse(readFileSync(join(cwd, path)));
  const report = () => statusReport(cwd, 'demo');
  assert.equal(report().taskBudget.state, 'provisional');
  for (const corrupt of [{ phase: 'PRIVATE-phase' }, { attempts: 'PRIVATE-count' }, { taskBudget: { hash: 'PRIVATE-hash' } }]) {
    put(path, { ...original, ...corrupt });
    assert.deepEqual(report().taskBudget, { state: 'unavailable' });
    assert.doesNotMatch(JSON.stringify(report()), /PRIVATE/);
  }
  put(path, original);
  put('.agents/factory/agents/demo.json', { phase: 'review', usage: { tokens: 'PRIVATE' }, taskBudget: {} });
  assert.deepEqual(report().taskBudget, { state: 'unavailable' });
  assert.doesNotMatch(JSON.stringify(report()), /PRIVATE/);
});

test('status discloses validated language only for a regular workflow file', async t => {
  const { storedLanguage, workflowLanguage } = await import('../scripts/factory-language.mjs');
  const cwd = mkdtempSync(join(tmpdir(), 'lang-status-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, '.agents/factory/workflows');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'demo.json');
  const state = { identity: 'description:Зроби PRIVATE', phase: 'proposal', tier: 'Standard' };
  writeFileSync(path, JSON.stringify(state));
  assert.equal(workflowLanguage(state, cwd), 'uk');
  assert.equal(statusReport(cwd, 'demo').workflow.language, undefined);
  assert.equal(readFileSync(path, 'utf8'), JSON.stringify(state));
  writeFileSync(path, JSON.stringify({ ...state, triage: { language: 'ja' } }));
  const report = statusReport(cwd, 'demo');
  assert.equal(report.workflow.language, 'ja');
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
  symlinkSync(path, join(dir, 'link.json'));
  assert.equal(storedLanguage(cwd, 'link'), undefined);
  writeFileSync(path, JSON.stringify({ ...state, triage: { language: 'invalid' } }));
  assert.equal(storedLanguage(cwd, 'demo'), undefined);
});

test('operator guidance and holds follow the saved language and preserve commands and state codes', t => {
  const { cwd, put } = project(t);
  const labels = { uk: 'потрібна дія', en: 'action required', pl: 'wymagane działanie', de: 'erforderliche Aktion',
    es: 'acción necesaria', fr: 'action requise', ja: '必要な操作', zh: '所需操作' };
  for (const [language, label] of Object.entries(labels)) {
    put('.agents/factory/workflows/demo.json', { ...w('apply', 'Strict'), triage: { language } });
    const op = factoryStatus(cwd, 'demo');
    assert.equal(op.phase, 'apply');
    assert.ok(op.line.includes(label));
    assert.ok(op.operatorAction.includes('/opsx:apply demo'));
    assert.ok(op.operatorAction.endsWith(P + 'verify demo --reviewed'));
    const held = holdFactory(cwd, 'demo', 'pause');
    assert.ok(held.operator.operatorAction.includes(RESUME));
    assert.equal(held.operator.running, false);
    if (language !== 'en') {
      assert.doesNotMatch(held.inFlight, /No Factory call/);
      assert.doesNotMatch(held.operator.operatorAction, /Operator pause/);
      assert.doesNotMatch(op.finished, /specification review/);
    }
    clearHold(cwd, 'demo');
  }
});

test('implicit-status: JSON selects a single effective workflow without writes', t => {
  const { cwd, put } = project(t);
  const file = name => '.agents/factory/workflows/' + name + '.json';
  function query(args, code = 0) {
    const result = kit(cwd, 'status', '--json', ...args);
    assert.equal(result.status, code, result.stderr);
    assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  }
  assert.deepEqual(query([], 1), { error: 'no-active-task' });
  assert.deepEqual(readdirSync(cwd), []);
  put(file('old'), w('exhausted'));
  put(file('done'), w('human-pr'));
  put(file('retired'), w('proposal'));
  put('openspec/changes/archive/2026-04-01-retired/tasks.md', '');
  for (const args of [[], ['--live']]) {
    assert.deepEqual(query(args, 1), { error: 'no-active-task' });
    assert.match(query(['old', ...args]).operator.operatorAction, /factory report old/);
  }
  put(file('demo'), { ...w('quick', 'Quick'), triage: { language: 'uk' } });
  put('.agents/factory/holds/demo.json', { kind: 'pause' });
  for (const args of [[], ['--live']]) assert.deepEqual(query(args), query(['demo', ...args]));
  assert.equal(kit(cwd, 'status').status, 1);
  put(file('alpha'), w('inspect'));
  assert.deepEqual(query([], 1), { error: 'multiple-active-tasks', names: ['alpha', 'demo'] });
  for (const invalid of ['{', {}, ' '.repeat(1048577)]) {
    put(file('bad'), invalid);
    assert.deepEqual(query([], 1), { error: 'state-unavailable' });
  }
  rmSync(join(cwd, file('bad')));
  symlinkSync('demo.json', join(cwd, file('bad')));
  assert.deepEqual(query([], 1), { error: 'state-unavailable' });
  rmSync(join(cwd, file('bad')));
  put('.agents/factory/events/demo.json', 'not JSON');
  assert.deepEqual(query(['--live'], 1), { error: 'state-unavailable' });
  assert.equal(query(['demo']).name, 'demo');
});

test('implicit-status discards a result on concurrent changes to process, journal or inventory', async t => {
  const { implicitStatus } = await import('../scripts/factory-discovery.mjs');
  for (const path of ['running/demo', 'events/demo', 'workflows/other', 'holds/demo']) {
    const { cwd, put } = project(t);
    put('.agents/factory/workflows/demo.json', w('apply'));
    let rendered = false;
    const result = implicitStatus(cwd, () => {
      rendered = true;
      put('.agents/factory/' + path + '.json', path.startsWith('holds') ? { kind: 'stop' }
        : path.startsWith('running') ? { pid: process.pid, host: hostname(), command: 'run', id: 'new' }
        : path.startsWith('events') ? { version: 1, runId: 'new', limits: null, calls: [], check: null, final: null }
        : w('proposal'));
      return { data: {} };
    });
    assert.ok(rendered);
    assert.deepEqual(result, { error: 'state-unavailable' }, path);
  }
});

test('implicit-status includes withdrawn readiness and rejects linked state directories', async t => {
  const { implicitStatus } = await import('../scripts/factory-discovery.mjs');
  const { cwd, put } = project(t);
  const prompt = { cycle: 1, limits: { repairs: 1 }, binaryDigest: 'a'.repeat(64) };
  put('.agents/factory/workflows/demo.json', { ...w('human-pr'), prompt: { ...prompt, cycle: '1' } });
  assert.deepEqual(implicitStatus(cwd), { error: 'state-unavailable' });
  put('.agents/factory/workflows/demo.json', { ...w('human-pr'), prompt });
  assert.equal(implicitStatus(cwd).workflow.phase, 'inspect');
  symlinkSync('workflows', join(cwd, '.agents/factory/holds'), 'dir');
  assert.deepEqual(implicitStatus(cwd), { error: 'state-unavailable' });
});

test('a stalled plan names the unchanged plan, the plan check and the free recheck', () => {
  const workflow = { ...w('proposal'), prompt: { cycle: 1, limits: { repairs: 1 } } };
  const agents = { ...a('planning-blocked'), specRounds: [1], stopReason: 'stalled', previous: 'Planned the greeting' };
  assert.match(operatorStatus({ name: 'demo', workflow, agents }).operatorAction,
    /Architect left the plan unchanged.*gate-check --review demo shows the local plan check.*prompt --continue demo checks the plan again for free/);
  const failed = { ...agents, stopReason: undefined, previous: 'Planning check failed' };
  assert.match(operatorStatus({ name: 'demo', workflow, agents: failed }).operatorAction, /did not pass its local check/);
  const other = { ...agents, stopReason: undefined };
  assert.doesNotMatch(operatorStatus({ name: 'demo', workflow, agents: other }).operatorAction, /checks the plan again for free/);
  const uk = operatorStatus({ name: 'demo', workflow: { ...workflow, triage: { language: 'uk' } }, agents }).operatorAction;
  assert.match(uk, /Architect залишив план без змін/);
});

// The worked example: ceiling $10, spent $8.04, and the next round (Implementer $3 plus Reviewer $1.01) costs $4.01.
function pausedTask(language, patch = {}) {
  const charge = (role, usd) => ({ role, costMicros: usd === null ? null : Math.round(usd * 1e6) });
  const charges = [charge('Architect', 2), charge('Reviewer', 1.03), charge('Implementer', 3), charge('Reviewer', 1.01), charge('Architect', 1)];
  const agents = {
    phase: 'budget', budgetResume: 'Implementer', automation: { budgetOnly: true, checks: [] }, approvedDigest: 'a'.repeat(64),
    taskBudget: { charges, effectiveLimits: { repairs: 1, costMicros: 10000000, initialCostMicros: 1000000 } },
    usage: { tokens: 50, costMicros: 8040000 }, ...patch,
  };
  const workflow = { ...w('apply'), prompt: { cycle: 1 }, triage: { language } };
  return operatorStatus({ name: 'demo', workflow, agents, call: 'gone' });
}

test('a paused budget-only task names spend, ceiling, round, need, suggestion and the raise, and the user decides', () => {
  const run = 'npx agent-orchestrator-kit factory prompt --continue demo';
  const forecast = pausedTask('en');
  assert.equal(forecast.required, true);
  assert.equal(forecast.operatorAction, 'Paused: the next round does not fit under the ceiling. Spent $8.04 of $10.00, $1.96 left; '
    + 'one round costs about $4.01, two rounds about $8.02. Suggested ceiling $17.00 (a raise of $7.00). You decide: '
    + run + ' --raise-ceiling USD continues the same step under the new ceiling; nothing runs until then');
  assert.equal(pausedTask('uk').operatorAction, 'Пауза: наступний раунд не вміщається в стелю. Витрачено $8.04 із $10.00, залишок $1.96; '
    + 'один раунд коштує приблизно $4.01, два раунди — приблизно $8.02. Рекомендована стеля $17.00 (підвищення на $7.00). '
    + 'Рішення за вами: ' + run + ' --raise-ceiling USD продовжує той самий крок із новою стелею; доти нічого не запускається');
  const spentAll = { usage: { tokens: 50, costMicros: 10040000 } };
  spentAll.taskBudget = { charges: [{ role: 'Architect', costMicros: 6000000 }, { role: 'Reviewer', costMicros: 30000 },
    { role: 'Implementer', costMicros: 3000000 }, { role: 'Reviewer', costMicros: 1010000 }],
  effectiveLimits: { repairs: 1, costMicros: 10000000, initialCostMicros: 1000000 } };
  assert.match(pausedTask('en', spentAll).operatorAction, /^Paused: the ceiling is reached\. Spent \$10\.04 of \$10\.00, \$0\.00 left\. One more round costs about \$4\.01, two rounds about \$8\.02\. Suggested ceiling \$19\.00 \(a raise of \$9\.00\)\./);
  assert.match(pausedTask('uk', spentAll).operatorAction, /^Пауза: стелю досягнуто\. Витрачено \$10\.04 із \$10\.00, залишок \$0\.00\. Ще один раунд/);
  const noBasis = { ...spentAll, budgetResume: 'Reviewer', taskBudget: { ...spentAll.taskBudget,
    charges: [{ role: 'Architect', costMicros: 10040000 }] } };
  assert.equal(pausedTask('en', noBasis).operatorAction, 'Paused: the ceiling is reached and no call price is known yet. Spent $10.04 of $10.00. '
    + 'Suggested ceiling $20.00 (a raise of $10.00). You decide: ' + run + ' --raise-ceiling USD continues the same step under the new ceiling; nothing runs until then');
  assert.match(pausedTask('uk', noBasis).operatorAction, /^Пауза: стелю досягнуто, а ціни виклику ще немає\. Витрачено \$10\.04 із \$10\.00\. Рекомендована стеля \$20\.00 \(підвищення на \$10\.00\)/);
  const unknown = { usage: { tokens: 50, costMicros: null } };
  assert.equal(pausedTask('en', unknown).operatorAction, 'Paused: the last call reported no cost, so the spend cannot be checked against the ceiling. '
    + 'You decide: ' + run + ' --unmeasured-cost USD records your estimate of that call in USD and continues the same step; nothing runs until then');
  assert.match(pausedTask('uk', unknown).operatorAction, /^Пауза: останній виклик не повідомив вартості.*--unmeasured-cost USD записує/);
  for (const language of ['en', 'uk', 'pl', 'es', 'de', 'fr', 'ja', 'zh']) {
    for (const patch of [{}, spentAll, noBasis, unknown]) {
      const action = pausedTask(language, patch).operatorAction;
      assert.match(action, /--(raise-ceiling|unmeasured-cost) USD/, language);
      assert.doesNotMatch(action, /raise-tokens|undefined|\{\d\}/, language);
    }
  }
  // A paused plan repair is a recoverable stop of a budget-only task as well.
  assert.match(pausedTask('en', { budgetResume: 'planning' }).operatorAction, /^Paused: .*--raise-ceiling USD/);
});

test('learning questions copy at most five held candidates with only the fields a person needs', () => {
  const candidate = i => ({ source: 'demo', ref: String(i).repeat(64).slice(0, 64), kind: 'review', topic: 'topic-' + i,
    role: 'Implementer', path: 'src/' + i + '.js', rule: 'Rule ' + i + '.', example: 'Example ' + i + '.', reason: 'PRIVATE reason', benefit: 'PRIVATE benefit' });
  assert.deepEqual(learningQuestions({}), []);
  assert.deepEqual(learningQuestions(null), []);
  assert.deepEqual(learningQuestions({ learningCandidates: 'PRIVATE' }), []);
  const questions = learningQuestions({ learningCandidates: [1, 2, 3, 4, 5, 6, 7].map(candidate) });
  assert.equal(questions.length, 5);
  assert.deepEqual(questions[0], { ref: '1'.repeat(64), topic: 'topic-1', role: 'Implementer', path: 'src/1.js', rule: 'Rule 1.', example: 'Example 1.' });
  assert.doesNotMatch(JSON.stringify(questions), /PRIVATE|source|kind/);
  assert.deepEqual(learningQuestions({ learningCandidates: [{ ...candidate(1), rule: 7 }, candidate(2)] }).map(item => item.topic), ['topic-2']);
});
