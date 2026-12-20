import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { project, failureRows, checkpointOf } from './fixtures/factory-cycle-project.js';
import { captureBaseline, reviewBoundary, projectChecks, reviewFailures } from '../scripts/factory-retries.mjs';
import { readPlan } from '../scripts/factory.mjs';
import { APPROVAL_BASIS, bindDiagnostic, codeSnapshot, currentApproval, currentDiagnostic, handoffContext, wholeLines } from '../scripts/factory-cycle.mjs';
import { callOrder } from '../scripts/factory-phase-models.mjs';

// Planning and approval. The fake provider, the project and the other cycle scenarios live in
// fixtures/factory-cycle-project.js and the factory-cycle-*.test.js files, which run in parallel.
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

test('the Implementer gets whole review lines without learning candidates, and a cut counts what it left out', t => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-handoff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'tasks.md'), ['- [x] 1.1 Done', '  Files: src/a.js', '- [ ] 2.1 [factory-verify] Verify', '  Files: package.json'].join('\n'));
  const lesson = 'LEARNING_V1 {"topic":"parser-tests","role":"Implementer","path":"src/a.js","rule":"r","example":"e","reason":"r","benefit":"b"}';
  const review = ['Fix the parser.', lesson, 'Add a test for empty input.'].join('\n');
  const run = { specRounds: [1], repairs: 1, automation: { checks: [] },
    byRole: { Architect: { attempts: 1 }, Implementer: { attempts: 1 }, Reviewer: { attempts: 2 } },
    reviewHistory: [{ kind: 'review', verdict: 'REQUEST CHANGES', summary: review }] };
  const work = handoffContext(dir, run, 'Implementer', review, false);
  assert.match(work, /Fix the parser\.\nAdd a test for empty input\./);
  assert.doesNotMatch(work, /LEARNING_V1/);
  // The Reviewer's own handoff keeps the text it was given.
  assert.ok(handoffContext(dir, run, 'Reviewer', review, false).includes(review));
  // Findings longer than the limit: whole lines in order, then one line that counts the rest.
  const findings = Array.from({ length: 60 }, (_, i) => 'Finding ' + String(i + 1).padStart(2, '0') + ' ' + 'x'.repeat(88));
  const long = { ...run, reviewHistory: [{ kind: 'review', verdict: 'REQUEST CHANGES', summary: findings.slice(0, 30).join('\n') }] };
  const cut = handoffContext(dir, long, 'Implementer', findings.slice(30).join('\n'), false);
  const lines = cut.split('\n');
  assert.ok(cut.length <= 4096, String(cut.length));
  assert.deepEqual(lines.slice(0, -1), findings.slice(0, lines.length - 1));
  assert.equal(lines.at(-1), '[truncated] ' + (61 - lines.length) + ' more lines omitted');
  assert.equal(wholeLines(findings.join('\n'), 4096), cut);
  assert.equal(wholeLines('short', 4096), 'short');
  const abc = ['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)].join('\n');
  assert.equal(wholeLines(abc, 70), 'a'.repeat(30) + '\n[truncated] 2 more lines omitted');
  for (const limit of [5, 30, 45, 91]) assert.ok(wholeLines(abc, limit).length <= limit, String(limit));
  // A single line longer than the limit is the only line that is cut.
  assert.equal(wholeLines('y'.repeat(5000), 4096), 'y'.repeat(4096));
  const first = wholeLines('z'.repeat(5000) + '\nrest', 4096);
  assert.ok(first.length <= 4096 && first.endsWith('\n[truncated] 1 more line omitted') && first.startsWith('zzz'));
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

test('one confirmation runs both reviews and full verification, keeps verdicts whose file reads were denied, then resumes without replay', t => {
  const p = project(t, 'approve');
  const expected = ['plan', 'spec-review', 'implement', 'Reviewer', 'verify'];
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.match(result.next, /Human PR review/);
  assert.equal(result.message, result.next);
  assert.deepEqual(result.usage, { tokens: 48, costMicros: 40000 });
  assert.deepEqual(p.calls(), expected);
  // The Reviewer's reply reports a denied file read: the verdict stays, the run is not a failure and the path stays private.
  assert.ok(!existsSync(join(p.cwd, '.agents/factory/failures/demo.jsonl')));
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_PATH/);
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
  // The hand-off holds whoever asks and whatever git does: another shell, staging and committing the same files.
  const saved = () => JSON.parse(readFileSync(join(p.cwd, '.agents/factory/workflows/demo.json'), 'utf8')).phase;
  const shell = { AW_OTHER_SHELL: '1', _: '/elsewhere', SHLVL: '7' };
  assert.equal(p.run(['status', 'demo', '--json'], undefined, 0, shell).workflow.phase, 'human-pr');
  assert.equal(p.run(['resume', 'demo'], undefined, 0, shell).phase, 'human-pr');
  assert.equal(saved(), 'human-pr');
  p.git('add', '-A');
  assert.equal(p.run(['status', 'demo', '--json']).workflow.phase, 'human-pr');
  p.git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'the finished work');
  assert.equal(p.run(['status', 'demo', '--json'], undefined, 0, shell).workflow.phase, 'human-pr');
  assert.equal(p.run(['resume', 'demo'], undefined, 0, shell).phase, 'human-pr');
  assert.equal(saved(), 'human-pr');
  assert.equal(p.resume().phase, 'human-pr');
  assert.deepEqual(p.calls(), expected);
  p.put('hello.cjs', 'module.exports = "changed";\n');
  const status = p.run(['status', 'demo', '--json']);
  assert.equal(status.workflow.phase, 'inspect');
  assert.notEqual(status.operator.phase, 'human-pr');
  assert.equal(p.run(['status', 'demo', '--json'], undefined, 0, shell).workflow.phase, 'inspect');
  const stale = p.resume(1);
  assert.equal(stale.phase, 'blocked');
  assert.notEqual(stale.operator.phase, 'human-pr');
  assert.notEqual(p.run(['status', 'demo', '--json']).workflow.phase, 'human-pr');
  assert.deepEqual(p.calls(), expected);
});

test('what the agents could not check is shown with the finished task, once, and never stops or changes it', t => {
  const p = project(t, 'untested');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  const expected = ['Dark mode — no browser here — open the page in dark mode.',
    'Real login — no domain here — sign in from a domain machine.'];
  assert.deepEqual(result.untested, expected);
  // The person is told what is left and asked; nothing is done and nothing is withheld because of the list.
  assert.match(result.message, /Not verified by the agent \(information only, nothing is blocked\):\n1\. Dark mode.*\n2\. Real login.*\nWill you check these yourself, or should I do what the agent asks/s);
  assert.match(result.message, /Human PR review/);
  assert.deepEqual(p.run(['status', 'demo', '--json']).agents.untested, expected);
  assert.equal(p.run(['resume', 'demo']).phase, 'human-pr');
  assert.deepEqual(p.calls(), ['plan', 'spec-review', 'implement', 'Reviewer', 'verify']);
  // A task that reported nothing carries no list and no question.
  const clean = project(t, 'approve').approve();
  assert.equal(clean.untested, undefined);
  assert.doesNotMatch(clean.message, /Not verified by the agent/);
});

test('a plan repair that leaves the plan unchanged stops as stalled, can be fixed by hand and continues without planning again', t => {
  const p = project(t, 'plan-fix');
  const plans = ['plan', 'plan'];
  const stopped = p.approve(1);
  assert.equal(stopped.phase, 'planning-blocked');
  assert.deepEqual(p.calls(), plans);
  assert.equal(checkpointOf(p).stopReason, 'stalled');
  assert.equal(checkpointOf(p).previous, 'Planning check failed');
  assert.match(stopped.operator.operatorAction,
    /Architect left the plan unchanged.*gate-check --review demo shows the local plan check.*prompt --continue demo checks the plan again for free/);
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
  assert.equal(result.byRole.Architect.attempts, 2);
  assert.equal(checkpointOf(p).stopReason, undefined);
  assert.match(p.read('review.md'), /APPROVE/);
});

test('after each review that asks for changes the architect revises the plan and the run goes on', t => {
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

test('an approval follows the files; one saved before the content digest keeps counting while the rest of it holds', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-approval-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'openspec/changes/demo');
  mkdirSync(join(dir, 'specs/demo'), { recursive: true });
  mkdirSync(join(cwd, '.agents'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd });
  const put = (file, text) => writeFileSync(join(cwd, file), text);
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node check.cjs\n');
  put('hello.cjs', 'one');
  for (const file of ['proposal.md', 'design.md', 'apply-notes.md', 'specs/demo/spec.md']) writeFileSync(join(dir, file), 'Plan');
  writeFileSync(join(dir, 'review.md'), 'Verdict: APPROVE\n');
  writeFileSync(join(dir, 'tasks.md'), '- [x] 1.1 Done\n- [x] 1.2 [factory-verify] Verify');
  const { digest } = readPlan(dir);
  const run = { digest, startedAt: 7 };
  const approved = code => ({
    phase: 'verify', approvedDigest: digest, plan: { startedAt: 7 }, byRole: { Reviewer: { attempts: 3 } },
    taskBudget: { calls: [{ role: 'Reviewer', fingerprint: 'f1' }] },
    approval: { plan: digest, code, fingerprint: 'f1', attempt: 3, basis: APPROVAL_BASIS },
  });
  const agents = approved(codeSnapshot(cwd, 'demo'));
  assert.equal(currentApproval(cwd, 'demo', agents, run), true);
  // The same files staged and committed are the same code.
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x'], { cwd });
  assert.equal(currentApproval(cwd, 'demo', agents, run), true);
  put('hello.cjs', 'two');
  assert.equal(currentApproval(cwd, 'demo', agents, run), false);
  put('hello.cjs', 'one');
  assert.equal(currentApproval(cwd, 'demo', agents, run), true);
  // Without the basis the digest came from another process and cannot be compared; the other conditions still decide.
  const legacy = approved('0'.repeat(64));
  delete legacy.approval.basis;
  assert.equal(currentApproval(cwd, 'demo', legacy, run), true);
  assert.equal(currentApproval(cwd, 'demo', { ...legacy, approvedDigest: 'f'.repeat(64) }, run), false);
  assert.equal(currentApproval(cwd, 'demo', { ...legacy, phase: 'Implementer' }, run), false);
  assert.equal(currentApproval(cwd, 'demo', approved('0'.repeat(64)), run), false, 'a stale content digest counts when it has the basis');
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
