import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserReport } from './fixtures/factory-cycle.js';
import { statusReply } from './fixtures/factory-auth.js';
import { captureBaseline, reviewBoundary, projectChecks, reviewFailures, PLANNING_REPAIRS } from '../scripts/factory-retries.mjs';
import { readPlan } from '../scripts/factory.mjs';
import { bindDiagnostic, codeSnapshot, currentDiagnostic, handoffContext } from '../scripts/factory-cycle.mjs';
import { callOrder } from '../scripts/factory-phase-models.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('consecutive incomplete rounds preserve review numbers and focus on the remaining files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-handoff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'tasks.md'), [
    '- [x] 1.1 Completed', '  Files: src/done.js',
    '- [ ] 1.2 Tests', '  Files: new file: tests/open.test.js',
    '- [ ] 2.1 [factory-verify] Verify', '  Files: package.json',
  ].join('\n'));
  const run = { specRounds: [1], unreviewed: [1, 2], repairs: 2,
    byRole: { Architect: { attempts: 1 }, Implementer: { attempts: 2 }, Reviewer: { attempts: 1 } } };
  const previous = handoffContext(dir, run, 'Implementer', 'x'.repeat(4096), false);
  assert.match(previous, /1\.2.*tests\/open\.test\.js/);
  assert.doesNotMatch(previous, /done\.js|package\.json/);
  assert.ok(previous.length <= 4096);
  const context = handoffContext(dir, { ...run, automation: { checks: [] },
    reviewHistory: [{ kind: 'review', verdict: 'REQUEST CHANGES', summary: 'Add regression coverage' }] },
  'Implementer', 'Still missing a test', false);
  assert.match(context, /Add regression coverage\nStill missing a test/);
  const at = callOrder(run);
  assert.deepEqual([2, 3, 4, 5].map(at), [
    { role: 'Implementer', attempt: 1, round: 1 },
    { role: 'Implementer', attempt: 2, round: 2 },
    { role: 'Implementer', attempt: 3, round: 3 },
    { role: 'Reviewer', attempt: 1, round: 3 },
  ]);
});

test('a code review whose reply could not be used keeps its place in the call order and is no review round', () => {
  const run = { specRounds: [1], unreviewed: [1], reviewFailures: [1, 2, 2], repairs: 2,
    byRole: { Architect: { attempts: 1 }, Implementer: { attempts: 2 }, Reviewer: { attempts: 5 } } };
  const at = callOrder(run);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(at), [
    { role: 'Architect', attempt: 1 },
    { role: 'Reviewer', attempt: 1, spec: true },
    { role: 'Implementer', attempt: 1, round: 1 },
    { role: 'Reviewer', attempt: 1, round: 1 },
    { role: 'Implementer', attempt: 2, round: 2 },
    { role: 'Reviewer', attempt: 2, round: 2 },
    { role: 'Reviewer', attempt: 3, round: 2 },
    { role: 'Reviewer', attempt: 4, round: 2 },
  ]);
  // Without any failure the order is the one earlier releases wrote.
  const plain = { ...run, reviewFailures: undefined };
  assert.deepEqual([2, 3, 4, 5].map(callOrder(plain)), [
    { role: 'Implementer', attempt: 1, round: 1 },
    { role: 'Implementer', attempt: 2, round: 2 },
    { role: 'Reviewer', attempt: 1, round: 2 },
    { role: 'Implementer', attempt: 3, round: 3 },
  ]);
});

test('the list of failed code reviews is validated before any count uses it', () => {
  const base = { specRounds: [1], byRole: { Implementer: { attempts: 3 } } };
  assert.deepEqual(reviewFailures(base), []);
  assert.deepEqual(reviewFailures({ ...base, reviewFailures: [1, 1, 3] }), [1, 1, 3]);
  for (const bad of ['1', [0], [1.5], [4], [2, 1], [1, 1, 1, 1], [1, 1, 2, 2, 3, 3, 3], { length: 1 }]) {
    assert.throws(() => reviewFailures({ ...base, reviewFailures: bad }), /Invalid Factory retry policy/, JSON.stringify(bad));
  }
  // Only the automatic cycle without a Codex phase schedule has such calls.
  assert.throws(() => reviewFailures({ ...base, specRounds: undefined, reviewFailures: [1] }), /Invalid Factory retry policy/);
  assert.throws(() => reviewFailures({ ...base, phasePlan: {}, reviewFailures: [1] }), /Invalid Factory retry policy/);
});

test('a reviewer asked again is told that the previous reply could not be accepted', t => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-handoff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'tasks.md'), ['- [x] 1.1 Done', '  Files: src/done.js', '- [ ] 1.2 [factory-verify] Verify', '  Files: package.json'].join('\n'));
  const run = { specRounds: [1], reviewFailures: [1], byRole: { Architect: { attempts: 1 }, Implementer: { attempts: 1 }, Reviewer: { attempts: 2 } } };
  const again = /previous review reply could not be accepted/;
  assert.match(handoffContext(dir, run, 'Reviewer', 'Done', false), again);
  assert.doesNotMatch(handoffContext(dir, { ...run, reviewFailures: [] }, 'Reviewer', 'Done', false), again);
  assert.doesNotMatch(handoffContext(dir, { ...run, byRole: { ...run.byRole, Implementer: { attempts: 2 } } }, 'Reviewer', 'Done', false), again);
  assert.doesNotMatch(handoffContext(dir, run, 'Implementer', 'Done', false), again);
});

// Runs in the fake Claude executable. Only the provider is simulated.
function claude(scenario) {
  const fs = require('node:fs');
  const request = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\n').pop());
  const { changeDir, role, operation, previous } = request;
  const step = operation ?? role;
  const log = '../calls';
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  fs.appendFileSync(log, step + '\n');
  const put = (file, value) => fs.writeFileSync(changeDir + '/' + file, value);
  const read = file => fs.readFileSync(changeDir + '/' + file, 'utf8');
  const answer = { summary: 'Done' };
  const finding = 'Specify the exported string.';
  if (step === 'plan') {
    fs.mkdirSync(changeDir + '/specs/greeting', { recursive: true });
    put('proposal.md', '## Why\nGreet users.\n## What Changes\nExport hello.\n## Capabilities\nGreeting.\n## Impact\nLibrary.\n'
      + (scenario === 'plan-fix' ? '' : '## Non-goals\nTranslation.\n## Acceptance criteria\nReturn hello.\n'));
    put('specs/greeting/spec.md', '## ADDED Requirements\n### Requirement: Greeting\nThe module SHALL export hello.\n#### Scenario: Default\n- **WHEN** loaded\n- **THEN** it exports hello\n');
    put('tasks.md', '- [ ] 1.1 Greeting\n  Files: hello.cjs\n  Do: Export hello.\n  Done-when: The module returns hello.\n'
      + '- [ ] 1.2 [factory-verify] Verify greeting\n  Files: check.cjs\n  Do: Run full checks.\n  Done-when: All checks pass.\n');
    const revise = previous?.includes(finding) && read('review.md').includes('REQUEST CHANGES');
    const plans = calls.filter(call => call === 'plan').length;
    put('design.md', (scenario === 'repair' && !revise) || (scenario === 'review-thrice' && plans < 3)
      ? 'Export a greeting.' : 'Export the string "hello".');
  } else if (step === 'spec-review') {
    const seen = calls.filter(call => call === 'spec-review').length;
    if (seen) fs.writeFileSync('../spec-previous-' + seen, previous ?? '');
    // Someone edits the plan by hand while it is reviewed: a harmless wording fix, or one that breaks the proposal.
    if (scenario === 'plan-edit' && !seen) put('design.md', read('design.md') + '\nKeep it plain.');
    if (scenario === 'plan-break' && !seen) put('proposal.md', read('proposal.md').replace(/## Non-goals[\s\S]*/, ''));
    const reject = !read('design.md').includes('"hello"');
    answer.verdict = reject ? 'REQUEST CHANGES' : 'APPROVE';
    answer.summary = (reject ? '1.1 | ✗ | ' + finding : '1.1 | ✓ | Clear export contract.')
      + '\n1.2 | ✓ | Full check covers export.';
    // A reply that cannot be recorded: no task lines, or no JSON at all.
    if (scenario === 'spec-retry-twice' || (['spec-retry', 'spec-prose'].includes(scenario) && !seen)) {
      answer.summary = 'PRIVATE_REVIEW Looks fine overall.';
      if (scenario === 'spec-prose') answer.prose = 'The plan looks good to me. PRIVATE_PROSE';
    }
  } else if (step === 'implement') {
    const attempt = calls.filter(call => call === 'implement').length;
    if (scenario === 'partial-rejected' && attempt === 2 && !previous.includes('instead of the audience')) process.exit(6);
    if (attempt) fs.writeFileSync('../previous', previous);
    const value = scenario === 'partial-rejected' && attempt === 2 ? 'hello again'
      : ['checks', 'browser', 'full-browser', 'nested', 'full-nested', 'full-tap'].includes(scenario) && !attempt ? 'wrong' : ['repair', 'adaptive'].includes(scenario) ? ['world', 'Hello', 'hello'][attempt] : 'hello';
    fs.writeFileSync('hello.cjs', 'module.exports = ' + JSON.stringify(value) + ';\n');
    if (attempt < 2 && ['partial', 'partial-rejected', 'unfinished'].includes(scenario)) {
      if (!attempt) answer.summary = 'Missing greeting test';
      else {
        if (!previous.includes('Open task IDs (excluding verification) 1.1') || !previous.includes('Missing greeting test')) process.exit(3);
        if (scenario !== 'unfinished') put('tasks.md', read('tasks.md').replace('[ ] 1.1', '[x] 1.1'));
      }
    } else put('tasks.md', read('tasks.md').replace('[ ] 1.1', '[x] 1.1'));
  } else if (step === 'Reviewer') {
    const asked = calls.filter(call => call === 'Reviewer').length;
    if (asked) fs.writeFileSync('../review-previous-' + asked, previous ?? '');
    if (['checks', 'code-checks'].includes(scenario) && !previous.includes('Check 1 exit 0')) process.exit(7);
    if (scenario === 'drift' || (scenario === 'drift-once' && !asked)) fs.appendFileSync('hello.cjs', '// changed during review');
    if (['drift', 'partial-rejected', 'reserve', 'unchanged'].includes(scenario)
        || (scenario === 'adaptive' && calls.filter(c => c === 'Reviewer').length < 2)
        || (scenario === 'repair' && !calls.includes('Reviewer'))) {
      answer.verdict = 'REQUEST CHANGES';
      answer.summary = 'Return the greeting instead of the audience.';
    } else answer.verdict = 'APPROVE';
    // A reply that is no verdict: prose without any result, or a verdict nobody defined.
    const unusable = scenario === 'code-always' || (scenario === 'code-twice' ? asked < 2
      : ['code-prose', 'code-verdict', 'code-checks'].includes(scenario) && !asked);
    if (unusable && scenario === 'code-verdict') answer.verdict = 'MAYBE';
    else if (unusable) answer.prose = 'PRIVATE_PROSE The code looks fine to me.';
  } else process.exit(2);
  const reused = scenario === 'reuse' && step === 'Reviewer';
  console.log(JSON.stringify({
    type: 'result', is_error: false,
    session_id: 'session-' + (reused ? calls.indexOf('spec-review') : calls.length),
    usage: { total_tokens: 12 }, total_cost_usd: scenario === 'reserve' && step === 'Reviewer' ? 8 : 0.01,
    ...(scenario === 'denied' && role === 'Reviewer' && { permission_denials: [{ tool_name: 'Read', tool_input: { file_path: 'PRIVATE_PATH' } }] }),
    result: answer.prose ?? JSON.stringify(answer),
  }));
}

function project(t, scenario, tier = 'Standard') {
  const dir = mkdtempSync(join(tmpdir(), 'factory cycle '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'project');
  const bin = join(dir, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(cwd, '.agents'), { recursive: true });
  for (const name of ['git', 'npx', 'sh']) {
    symlinkSync(execFileSync('which', [name], { encoding: 'utf8' }).trim(), join(bin, name));
  }
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(join(root, 'node_modules/.bin/openspec'), join(bin, 'openspec'));
  writeFileSync(join(bin, 'claude'), '#!' + process.execPath + '\n' + statusReply.claude
    + '\n(' + claude + ')(' + JSON.stringify(scenario) + ');\n', { mode: 0o700 });
  const env = {
    PATH: bin, HOME: dir, npm_config_offline: 'true', npm_config_loglevel: 'error',
    DO_NOT_TRACK: '1', OPENSPEC_TELEMETRY: '0', GIT_CONFIG_NOSYSTEM: '1',
  };
  const git = (...args) => execFileSync('git', args, { cwd, env });
  git('init', '-q');
  const put = (file, body) => writeFileSync(join(cwd, file), body);
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node --test --test-reporter=tap check.cjs\n');
  put('hello.cjs', '');
  put('check.cjs', `const fs = require('node:fs');
    fs.appendFileSync('../calls', 'verify\\n');
    const assert = require('node:assert/strict');
    require('node:test')('greeting', () => assert.equal(require('./hello.cjs'), 'hello'));
    assert.match(fs.readFileSync('openspec/changes/demo/tasks.md', 'utf8'), /- \\[ \\] 1.2/);`);
  if (['checks', 'code-checks'].includes(scenario)) put('.agents/factory-checks.json', '[["node","check.cjs"]]');
  if (scenario.includes('nested') || scenario === 'full-tap') {
    mkdirSync(join(cwd, 'test'));
    const file = scenario === 'full-tap' ? 'test/red.cjs' : 'test/a.test.cjs';
    const assertion = "test('PRIVATE_TITLE', () => require('node:assert').equal(require('../hello.cjs'), 'hello'));";
    put(file, "const test = require('node:test');\n" + (scenario === 'full-tap' ? assertion : "test.describe('parent', () => {" + assertion + "});"));
    const command = ['node', '--test', '--test-reporter=tap', file];
    if (scenario === 'nested') put('.agents/factory-checks.json', JSON.stringify([command]));
    else put('.agents/orchestrator.yaml', 'verifier:\n  test_command: ' + command.join(' ') + '\n');
  }
  if (scenario.includes('browser')) {
    mkdirSync(join(cwd, 'tests'));
    put('tests/cart.spec.ts', '');
    put('cart.spec.ts', '');
    put('browser.cjs', `if (require('./hello.cjs') !== 'hello') {
      console.error('stderr PRIVATE_LOG');
      console.log(JSON.stringify(${JSON.stringify(browserReport())}));
      process.exitCode = 1;
    }`);
    if (scenario === 'browser') put('.agents/factory-checks.json', '[["node","browser.cjs","--reporter=json","PRIVATE_ARG"]]');
    else put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node browser.cjs --reporter=json\n');
  }
  git('add', '.');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
  const calls = () => existsSync(join(dir, 'calls')) ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') : [];
  const read = file => readFileSync(join(cwd, 'openspec/changes/demo', file), 'utf8');
  function run(args, input, expected = 0) {
    const child = spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), 'factory', ...args], {
      cwd, env, encoding: 'utf8', input: JSON.stringify(input), timeout: 90000,
    });
    assert.equal(child.status, expected, [args.join(' '), child.error, child.stderr, child.stdout, calls()].join('\n'));
    if (args[0] === 'verify' && expected === 1) {
      assert.match(child.stderr, /Use factory prompt --continue for automatic review/);
      return;
    }
    return JSON.parse(child.stdout);
  }
  const prompt = ['prompt', '--json'];
  const preview = run(prompt, { name: 'demo', description: 'Add a greeting module', answers: { mode: 'auto', tier, ...(scenario === 'partial-rejected' && { repairs: 1 }) } });
  assert.equal(preview.phase, 'preview');
  assert.equal(preview.preview.tier, tier);
  assert.equal(preview.preview.cycle, 1);
  assert.deepEqual(calls(), []);
  const approve = code => run(prompt, { ...preview.request, confirm: preview.confirmation }, code);
  const resume = code => run([...prompt, '--continue', 'demo'], undefined, code);
  return { approve, calls, read, run, resume, put, cwd, previous: () => readFileSync(join(dir, 'previous'), 'utf8'),
    outside: file => readFileSync(join(dir, file), 'utf8') };
}

test('one confirmation runs both reviews and full verification, then resumes without replay', t => {
  const p = project(t, 'approve');
  const expected = ['plan', 'spec-review', 'implement', 'Reviewer', 'verify'];
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.match(result.next, /Human PR review/);
  assert.equal(result.message, result.next);
  assert.deepEqual(result.usage, { tokens: 48, costMicros: 40000 });
  assert.deepEqual(p.calls(), expected);
  assert.match(p.read('review.md'), /APPROVE/);
  assert.match(p.read('apply-notes.md'), /Clear export contract/);
  assert.match(p.read('tasks.md'), /- \[x\] 1\.1[\s\S]*- \[x\] 1\.2/);
  const [evidence] = p.run(['report', 'demo', '--json']).checks;
  assert.equal(evidence.scope, 'full');
  assert.equal(evidence.status, 'PASS');
  assert.equal(p.run(['status', 'demo', '--json']).workflow.phase, 'human-pr');
  assert.equal(p.run(['resume', 'demo']).phase, 'human-pr');
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), expected);
  p.put('hello.cjs', 'module.exports = "changed";\n');
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.workflow.phase, 'inspect');
  assert.notEqual(status.operator.phase, 'human-pr');
  const stale = p.resume(1);
  assert.equal(stale.phase, 'blocked');
  assert.notEqual(stale.operator.phase, 'human-pr');
  assert.notEqual(p.run(['status', 'demo', '--json']).workflow.phase, 'human-pr');
  assert.deepEqual(p.calls(), expected);
});

test('reviews whose reading of a file was denied keep their verdicts and run once each', t => {
  const p = project(t, 'denied');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.deepEqual(result.usage, { tokens: 48, costMicros: 40000 });
  assert.match(p.read('review.md'), /APPROVE/);
  assert.ok(!existsSync(join(p.cwd, '.agents/factory/failures/demo.jsonl')));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_PATH/);
});

test('a plan that fails its check after the last repair can be fixed by hand and continues without planning again', t => {
  const p = project(t, 'plan-fix');
  const plans = Array(1 + PLANNING_REPAIRS).fill('plan');
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'planning-blocked');
  assert.deepEqual(p.calls(), plans);
  assert.match(stopped.operator.operatorAction, /gate-check --review demo lists the errors.*prompt --continue demo checks the plan again for free/);
  assert.doesNotMatch(stopped.operator.operatorAction, /new task|Terminal/);
  // The same check that the operator is pointed to names the missing sections.
  const gate = spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), 'gate-check', '--review', 'demo'], { cwd: p.cwd, encoding: 'utf8' });
  assert.match(gate.stdout + gate.stderr, /Non-goals/);
  // Still broken: the check runs again, nothing is paid, nothing is reserved.
  const still = p.resume(1);
  assert.equal(still.phase, 'planning-blocked');
  assert.deepEqual(p.calls(), plans);
  assert.deepEqual(still.usage, stopped.usage);
  p.put('openspec/changes/demo/proposal.md', p.read('proposal.md') + '## Non-goals\nTranslation.\n## Acceptance criteria\nReturn hello.\n');
  const result = p.resume();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), [...plans, 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.equal(result.byRole.Architect.attempts, 1 + PLANNING_REPAIRS);
  assert.match(p.read('review.md'), /APPROVE/);
});

const failureRows = p => readFileSync(join(p.cwd, '.agents/factory/failures/demo.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));

test('a spec review reply that cannot be recorded is asked for once more and its reason is kept', t => {
  for (const [scenario, reason, words] of [['spec-retry', 'REVIEW_TASK_LINES', /PRIVATE_REVIEW/], ['spec-prose', 'INVALID_JSON', /PRIVATE_PROSE/]]) {
    const p = project(t, scenario);
    const result = p.approve();
    assert.equal(result.phase, 'human-pr', scenario);
    assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review', 'implement', 'Reviewer', 'verify'], scenario);
    assert.match(p.outside('spec-previous-1'), /previous reply could not be accepted.*N\.N \| ✓ \| reason/s, scenario);
    assert.match(p.read('review.md'), /APPROVE/);
    assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 }, scenario);
    assert.equal(result.byRole.Reviewer.attempts, 3, scenario);
    // The reason and the reviewer's own words are on record, privately. Nothing a chat reads carries them.
    const [row, ...rest] = failureRows(p);
    assert.deepEqual(rest, [], scenario);
    assert.equal(row.reason, reason, scenario);
    assert.equal(row.role, 'Reviewer');
    assert.equal(row.phase, 'spec-review');
    assert.equal(row.retry, true);
    assert.deepEqual([row.tokens, row.costMicros], [12, 10000]);
    assert.match(row.excerpt, words, scenario);
    assert.equal(statSync(join(p.cwd, '.agents/factory/failures/demo.jsonl')).mode & 0o077, 0);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/, scenario);
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.failures.map(({ reason, retry }) => ({ reason, retry })), [{ reason, retry: true }], scenario);
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE_/, scenario);
  }
});

test('two unusable spec review replies stop the run with the reason instead of an uncertain call', t => {
  const p = project(t, 'spec-retry-twice');
  const result = p.approve(1);
  assert.equal(result.phase, 'planning-blocked');
  assert.equal(result.diagnostic.reason, 'REVIEW_TASK_LINES');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['REVIEW_TASK_LINES', true], ['REVIEW_TASK_LINES', false]]);
  // Both calls are paid and on record; nothing stays reserved and nothing is replayed.
  const checkpoint = JSON.parse(readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8'));
  assert.equal(checkpoint.phase, 'planning-blocked');
  assert.equal(checkpoint.reserved, undefined);
  assert.equal(checkpoint.byRole.Reviewer.attempts, 2);
  assert.deepEqual(result.usage, { tokens: 36, costMicros: 30000 });
  assert.equal(p.resume(1).phase, 'planning-blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
});

test('a task whose bound files changed is refused with the likely cause and the refusal is logged', t => {
  const p = project(t, 'spec-retry-twice');
  assert.equal(p.approve(1).phase, 'planning-blocked');
  const map = join(p.cwd, '.agents/factory/prompts/demo/providers.json');
  writeFileSync(map, readFileSync(map, 'utf8') + '\n');
  const refused = p.resume(1);
  assert.equal(refused.phase, 'blocked');
  assert.match(refused.next, /installed Factory release changed.*start a new one/s);
  assert.deepEqual(failureRows(p).map(row => row.reason).slice(-1), ['BINDING_CHANGED']);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'spec-review']);
});

const checkpointOf = p => JSON.parse(readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8'));

test('a code review reply that is no verdict is asked for once more and its reason is kept', t => {
  for (const [scenario, reason, words] of [['code-prose', 'INVALID_JSON', /PRIVATE_PROSE/], ['code-verdict', 'INVALID_VERDICT', undefined]]) {
    const p = project(t, scenario);
    const result = p.approve();
    assert.equal(result.phase, 'human-pr', scenario);
    assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'verify'], scenario);
    assert.match(p.outside('review-previous-1'), /previous review reply could not be accepted.*a summary and a verdict/s, scenario);
    assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 }, scenario);
    // One spec review, one failed code review and the review that counts.
    assert.equal(result.byRole.Reviewer.attempts, 3, scenario);
    assert.deepEqual(checkpointOf(p).reviewFailures, [1], scenario);
    assert.equal(checkpointOf(p).reserved, undefined, scenario);
    assert.match(p.read('tasks.md'), /- \[x\] 1\.1[\s\S]*- \[x\] 1\.2/, scenario);
    const [row, ...rest] = failureRows(p);
    assert.deepEqual(rest, [], scenario);
    assert.equal(row.role, 'Reviewer', scenario);
    assert.equal(row.phase, 'review', scenario);
    assert.equal(row.retry, true, scenario);
    assert.equal(row.attempt, 1, scenario);
    assert.deepEqual([row.tokens, row.costMicros], [12, 10000], scenario);
    if (reason) assert.equal(row.reason, reason, scenario);
    if (words) assert.match(row.excerpt, words, scenario);
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/, scenario);
    const status = p.run(['status', 'demo', '--json']);
    assert.deepEqual(status.failures.map(item => item.retry), [true], scenario);
    assert.doesNotMatch(JSON.stringify(status), /PRIVATE_/, scenario);
  }
});

test('a code review asked again reuses the passing local check of the same code', t => {
  const p = project(t, 'code-checks');
  assert.equal(p.approve().phase, 'human-pr');
  // The first verify is the local project check, the last one the full verification. The check is not run twice.
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'verify', 'Reviewer', 'Reviewer', 'verify']);
  assert.match(p.outside('review-previous-1'), /Check 1 exit 0/);
  assert.equal(checkpointOf(p).checkHistory.length, 1);
});

test('two unusable code review replies stop the run at the review and the same command asks again', t => {
  const p = project(t, 'code-twice');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.equal(result.diagnostic.reason, 'INVALID_JSON');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer']);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|uncertain/);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['INVALID_JSON', true], ['INVALID_JSON', false]]);
  // Both calls are paid and on record. Nothing stays reserved and the review is not marked as done.
  const stopped = checkpointOf(p);
  assert.equal(stopped.phase, 'Reviewer');
  assert.equal(stopped.reserved, undefined);
  assert.deepEqual(stopped.reviewFailures, [1, 1]);
  assert.equal(stopped.byRole.Reviewer.attempts, 3);
  assert.deepEqual(result.usage, { tokens: 60, costMicros: 50000 });
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.operator.phase, 'agents:Reviewer');
  assert.equal(status.operator.running, false);
  assert.match(status.operator.operatorAction, /factory prompt --continue demo/);
  assert.deepEqual(status.failures.map(row => row.reason), ['INVALID_JSON', 'INVALID_JSON']);
  // The operator asks again with the same command: the third answer is a verdict and the cycle goes on.
  const done = p.resume();
  assert.equal(done.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'Reviewer', 'verify']);
  assert.deepEqual(done.usage, { tokens: 72, costMicros: 60000 });
  assert.deepEqual(checkpointOf(p).reviewFailures, [1, 1]);
});

test('a reviewer that never answers with a verdict is asked a bounded number of times', t => {
  const p = project(t, 'code-always');
  assert.equal(p.approve(1).phase, 'blocked');
  assert.equal(p.resume(1).phase, 'blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'Reviewer']);
  assert.deepEqual(checkpointOf(p).reviewFailures, [1, 1, 1]);
  // The fourth call for the same round has no retry left: it ends as the reserved call that is never replayed.
  const last = p.resume(1);
  assert.equal(last.phase, 'uncertain');
  assert.deepEqual(p.calls().filter(call => call === 'Reviewer').length, 4);
  assert.equal(checkpointOf(p).phase, 'uncertain');
  assert.equal(checkpointOf(p).reserved, 'Reviewer');
  assert.equal(p.resume(1).phase, 'uncertain');
  assert.deepEqual(p.calls().filter(call => call === 'Reviewer').length, 4);
  assert.deepEqual(failureRows(p).map(row => row.reason), ['INVALID_JSON', 'INVALID_JSON', 'INVALID_JSON', 'INVALID_JSON']);
});

test('Strict repairs a rejected plan, a code finding and a confirmed test failure with fresh reviews', t => {
  const p = project(t, 'repair', 'Strict');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan', 'spec-review',
    'implement', 'Reviewer', 'implement', 'Reviewer', 'verify', 'implement', 'Reviewer', 'verify']);
  assert.deepEqual(result.usage, { tokens: 120, costMicros: 100000 });
  assert.match(p.read('review.md'), /APPROVE[\s\S]*Previous findings[\s\S]*Specify the exported string/);
  assert.equal(result.byRole.Reviewer.attempts, 5);
  assert.equal(p.run(['resume', 'demo']).attempts, 2);
});

test('reusing the spec reviewer session for code review blocks verification and preserves the open task', t => {
  const p = project(t, 'reuse');
  assert.equal(p.approve(1).phase, 'blocked');
  p.run(['verify', 'demo', '--reviewed'], undefined, 1);
  assert.equal(p.resume(1).phase, 'blocked');
  assert.match(p.read('tasks.md'), /- \[ \] 1\.2/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer']);
});

test('code that keeps changing during its reviews is reviewed once more, then stops with the reason and verification pending', t => {
  const p = project(t, 'drift');
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'blocked');
  assert.equal(stopped.diagnostic.reason, 'CODE_CHANGED');
  assert.match(p.read('tasks.md'), /- \[ \] 1\.2/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer']);
  assert.deepEqual(failureRows(p).map(row => [row.reason, row.retry]), [['CODE_CHANGED', true], ['CODE_CHANGED', false]]);
});

test('a fix made by hand during a code review is reviewed again instead of stopping the run', t => {
  const p = project(t, 'drift-once');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'Reviewer', 'verify']);
  assert.match(readFileSync(join(p.cwd, 'hello.cjs'), 'utf8'), /changed during review/);
});

test('after each review that asks for changes the architect revises the plan, up to six times, and the run goes on', t => {
  const p = project(t, 'review-thrice');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  // Three reviews in a row ask for changes. Earlier releases stopped at the third: two repairs were the limit.
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'plan', 'spec-review', 'plan', 'spec-review', 'plan', 'spec-review',
    'implement', 'Reviewer', 'verify']);
  assert.equal(result.byRole.Architect.attempts, 4);
  assert.match(p.read('review.md'), /APPROVE/);
  // The saved task with three plan repairs loads again: continuing reports the finished result and calls nobody.
  assert.equal(p.resume().phase, 'human-pr');
  assert.equal(p.calls().length, 11);
});

test('a plan edited during its review is checked again and reviewed as edited, a broken edit is repaired first', t => {
  const edit = project(t, 'plan-edit');
  const edited = edit.approve();
  assert.equal(edited.phase, 'human-pr', JSON.stringify(edited));
  assert.deepEqual(edit.calls(), ['plan', 'spec-review', 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.match(edit.read('design.md'), /Keep it plain/);
  assert.deepEqual(failureRows(edit).map(row => [row.reason, row.retry]), [['PLAN_CHANGED', true]]);
  const broken = project(t, 'plan-break');
  const repaired = broken.approve();
  assert.equal(repaired.phase, 'human-pr', JSON.stringify(repaired));
  assert.deepEqual(broken.calls(), ['plan', 'spec-review', 'plan', 'spec-review', 'implement', 'Reviewer', 'verify']);
  assert.match(broken.read('proposal.md'), /## Non-goals/);
});

test('a partial implementation uses a completion before the first code review', t => {
  const p = project(t, 'partial');
  const r = p.approve();
  assert.equal(r.phase, 'human-pr');
  assert.equal(r.byRole.Reviewer.attempts, 2);
  assert.deepEqual(r.usage, { tokens: 60, costMicros: 50000 });
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement', 'Reviewer', 'verify']);
});

test('partial work cannot exhaust repairs in a loop or reach a reviewer', t => {
  const p = project(t, 'unfinished');
  const r = p.approve(1);
  assert.equal(r.phase, 'blocked');
  assert.match(r.operator.operatorAction, /No progress/);
  assert.equal(p.resume(1).phase, 'blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement']);
});

test('a rejected repair retains private findings and stops without claiming a monetary overrun', t => {
  const p = project(t, 'partial-rejected');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.match(result.message, /Reviewer requested changes.*exhausted.*previous/);
  assert.ok(result.usd.remainingUsd > 0);
  assert.doesNotMatch(JSON.stringify(result), /instead of the audience/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.equal(state.previous, 'Return the greeting instead of the audience.');
  assert.equal(p.resume(1).phase, 'blocked');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'implement', 'Reviewer', 'implement', 'Reviewer']);
  assert.equal(state.reviewHistory.filter(r => r.kind === 'review').length, 2);
});

test('project checks run outside the provider before review and return failures to the implementer', t => {
  const p = project(t, 'checks');
  assert.equal(p.approve().phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'verify', 'implement', 'verify', 'Reviewer', 'verify']);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.deepEqual(state.failedChecks, [1]);
  assert.equal(state.checkHistory.length, 2);
  const budget = p.run(['status', 'demo', '--json']).taskBudget;
  assert.equal(budget.completions.used, 0);
  assert.equal(budget.repairs.used, 1);
});

test('Standard grants another repair beyond its forecast while the revision changes and the pair fits', t => {
  const p = project(t, 'adaptive');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer',
    'implement', 'Reviewer', 'implement', 'Reviewer', 'verify']);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.equal(state.taskBudget.originalLimits.repairs, 1);
  assert.equal(state.repairs, 2);
  assert.equal(state.reviewHistory.length, 4);
  assert.equal(p.resume().phase, 'human-pr');
});

test('a positive balance that cannot cover the previous reviewer cost blocks another fix', t => {
  const p = project(t, 'reserve');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.ok(result.usd.remainingUsd > 0);
  assert.match(result.message, /Insufficient funds/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer']);
});

test('an unchanged rejected revision cannot trigger another paid review', t => {
  const p = project(t, 'unchanged');
  const result = p.approve(1);
  assert.equal(result.phase, 'blocked');
  assert.match(result.message, /No progress/);
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'implement']);
  assert.equal(p.resume(1).phase, 'blocked');
});

test('pre-existing edits are outside review only while unchanged and unstaged', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-boundary-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd });
  git('init', '-q');
  const backup = mkdtempSync(join(tmpdir(), 'factory-before-'));
  t.after(() => rmSync(backup, { recursive: true, force: true }));
  for (const dir of [cwd, backup]) {
    mkdirSync(join(dir, 'openspec/changes/demo'), { recursive: true });
    for (const path of ['AGENTS.md', 'openspec/changes/demo/tasks.md', 'feature.js', '.gitignore']) {
      writeFileSync(join(dir, path), 'prior');
    }
  }
  const baseline = captureBaseline(cwd, 'demo');
  assert.equal(baseline.length, 3);
  const imported = captureBaseline(cwd, 'demo', backup);
  const contract = reviewBoundary(cwd, 'demo', imported);
  assert.match(contract, /AGENTS.md/);
  assert.doesNotMatch(contract, /feature.js|tasks.md/);
  git('add', 'AGENTS.md');
  writeFileSync(join(cwd, '.gitignore'), 'changed');
  assert.equal(reviewBoundary(cwd, 'demo', imported), '');
  assert.throws(() => captureBaseline(cwd, 'demo', backup));
});

for (const scenario of ['browser', 'full-browser']) test('browser-location ' + scenario, t => {
  const p = project(t, scenario);
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.match(p.previous(), /"category":"browser".*"path":"tests\/cart.spec.ts","line":42/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.doesNotMatch(JSON.stringify([state.reviewHistory, state.checkHistory, p.previous()]), /PRIVATE_LOG|PRIVATE_ARG|browser.cjs/);
  assert.doesNotMatch(JSON.stringify([result, p.run(['status', 'demo', '--live', '--json']), p.run(['report', 'demo', '--json'])]), /cart.spec.ts|PRIVATE_LOG/);
  assert.equal(state.byRole.Reviewer.attempts, scenario === 'browser' ? 2 : 3);
});

test('tap-case-without-location preserves learning and permits full repair', t => {
  const p = project(t, 'full-tap');
  assert.equal(p.approve().phase, 'human-pr');
  assert.match(p.previous(), /"category":"assertion","locations":\[\],"omitted":1/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.doesNotMatch(JSON.stringify([state.reviewHistory, p.previous()]), /red.cjs|PRIVATE_TITLE|cases/);
  const cache = JSON.parse(p.read('../../../.agents/factory/learning/cache.json'));
  assert.equal(cache.observations.length, 1);
  assert.equal(cache.observations[0].path, 'test/red.cjs');
  assert.match(cache.observations[0].fingerprint, /^[a-f0-9]{64}$/);
});

test('nested TAP allows a local retry but cannot authorize a full retry or learning', t => {
  const local = project(t, 'nested');
  assert.equal(local.approve().phase, 'human-pr');
  assert.match(local.previous(), /"category":"assertion","locations":\[{"path":"test\/a.test.cjs","line":2}\],"omitted":0/);
  const full = project(t, 'full-nested');
  assert.equal(full.approve(1).phase, 'blocked');
  assert.equal(full.calls().filter(step => step === 'implement').length, 1);
  assert.equal(existsSync(join(full.cwd, '.agents/factory/learning/cache.json')), false);
});

test('resumed diagnostics require the current plan, code, round, inventory and last attempt', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-resume-check-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'openspec/changes/demo');
  mkdirSync(join(dir, 'specs/demo'), { recursive: true });
  mkdirSync(join(cwd, '.agents/factory'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd });
  const put = (file, text) => writeFileSync(join(cwd, file), text);
  put('.agents/factory/demo.json', '{"attempts":0}');
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node check.cjs\n');
  put('a.test.js', '');
  for (const file of ['proposal.md', 'design.md', 'apply-notes.md', 'specs/demo/spec.md']) writeFileSync(join(dir, file), 'Plan');
  writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE\n');
  writeFileSync(join(dir, 'tasks.md'), '- [x] 1.1 Done\n- [ ] 1.2 [factory-verify] Verify');
  const { digest } = readPlan(dir);
  const code = codeSnapshot(cwd, 'demo');
  const diagnostic = { check: 1, category: 'assertion', exitCode: 1, locations: [{ path: 'a.test.js', line: 17 }], omitted: 0 };
  const summary = 'é'.repeat(4000) + '\nBlocker: preserve this finding.';
  const run = {
    approvedDigest: digest, plan: { digest }, byRole: { Implementer: { attempts: 1 } }, repairs: 1,
    failedChecks: [1], automation: { checks: [] },
    checkHistory: [{ round: 1, attempt: 1, code, failed: true, results: [diagnostic] }],
    reviewHistory: [{ kind: 'review', summary }, { kind: 'checks', code, summary: 'PRIVATE_ARG' }],
  };
  run.reviewHistory.at(-1).binding = bindDiagnostic(cwd, 'demo', run, code, diagnostic);
  const resume = modify => {
    const restored = JSON.parse(JSON.stringify(run));
    modify?.(restored);
    return handoffContext(dir, restored, 'Implementer', 'PRIVATE_ARG a.test.js', false, currentDiagnostic(cwd, 'demo', restored));
  };
  const previous = resume();
  assert.match(previous, /Untrusted check data: .*a.test.js.*\nBlocker: preserve this finding/);
  assert.match(previous, /\[truncated\]/);
  assert.doesNotMatch(previous, /PRIVATE_ARG/);
  assert.ok(previous.length <= 4096);
  assert.equal(run.reviewHistory[0].summary, summary);
  for (const modify of [
    r => r.byRole.Implementer.attempts++, r => r.checkHistory[0].attempt++, r => r.checkHistory.push({}),
    r => { delete r.reviewHistory.at(-1).binding; }, r => { r.checkHistory[0].results[0].locations[0].line = 13; },
  ]) assert.doesNotMatch(resume(modify), /a.test.js|PRIVATE_ARG/);
  put('.agents/factory/demo.json', '{"attempts":1}');
  assert.doesNotMatch(resume(), /a.test.js/);
  put('.agents/factory/demo.json', '{"attempts":0}');
  put('a.test.js', 'changed');
  assert.doesNotMatch(resume(), /a.test.js/);
  put('a.test.js', '');
  writeFileSync(join(dir, 'design.md'), 'New plan');
  assert.doesNotMatch(resume(), /a.test.js/);
});

test('local checks drain an oversized UTF-8 report, ignore stderr and keep only safe metadata', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-large-check-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'emit.cjs'), `
    console.error('PRIVATE_STDERR');
    process.stdout.write('é'.repeat(5 * 1024 * 1024), () => require('node:fs').writeFileSync('complete', ''));
    process.exitCode = 1;`);
  const results = projectChecks(cwd, { checks: [['node', 'emit.cjs', '--reporter=json', 'PRIVATE_ARG']] }, 10000, () => false);
  assert.ok(existsSync(join(cwd, 'complete')));
  assert.deepEqual(results, { failed: true, results: [{ check: 1, exitCode: 1, category: 'exit', locations: [], omitted: null }] });
});
