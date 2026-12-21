import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserReport } from './factory-cycle.js';
import { statusReply } from './factory-auth.js';
import { installFastNpx } from './fast-npx.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

// One project with a fake provider for the whole automatic cycle. The CLI, gate-check, hooks and the cycle worker are real.
// Runs in the fake Claude executable. Only the provider is simulated.
function claude(scenario) {
  const fs = require('node:fs');
  const request = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\n').pop());
  const { changeDir, role, operation, previous } = request;
  const step = request.slot ? 'analysis' : request.proposals ? 'synthesis' : operation ?? role;
  const log = '../calls';
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  fs.appendFileSync(log, step + '\n');
  // What the provider request says is left of the repairs: a count, never more than before.
  fs.appendFileSync('../remaining-repairs', request.remaining.repairs + '\n');
  const put = (file, value) => fs.writeFileSync(changeDir + '/' + file, value);
  const read = file => fs.readFileSync(changeDir + '/' + file, 'utf8');
  const answer = { summary: 'Done' };
  const finding = 'Specify the exported string.';
  if (step === 'analysis') {
    if (process.argv[process.argv.indexOf('--tools') + 1] !== 'Read,Grep,Glob') process.exit(9);
    answer.summary = 'Proposal ' + request.slot;
  } else if (step === 'plan' || step === 'synthesis') {
    if (step === 'synthesis' && new Set(request.proposals).size !== 3) process.exit(9);
    fs.mkdirSync(changeDir + '/specs/greeting', { recursive: true });
    put('proposal.md', '## Why\nGreet users.\n## What Changes\nExport hello.\n## Capabilities\nGreeting.\n## Impact\nLibrary.\n'
      + (scenario === 'plan-fix' ? '' : '## Non-goals\nTranslation.\n## Acceptance criteria\nReturn hello.\n'));
    put('specs/greeting/spec.md', '## ADDED Requirements\n### Requirement: Greeting\nThe module SHALL export hello.\n#### Scenario: Default\n- **WHEN** loaded\n- **THEN** it exports hello\n');
    put('tasks.md', '- [ ] 1.1 Greeting\n  Files: hello.cjs\n  Do: Export hello.\n  Done-when: The module returns hello.\n'
      + '- [ ] 1.2 [factory-verify] Verify greeting\n  Files: check.cjs\n  Do: Run full checks.\n  Done-when: All checks pass.\n');
    const revise = previous?.includes(finding) && read('review.md').includes('REQUEST CHANGES');
    const plans = calls.filter(call => call === 'plan').length;
    if (plans) fs.writeFileSync('../plan-previous-' + plans, previous ?? '');
    const rejected = (scenario === 'repair' && !revise) || (scenario === 'review-thrice' && plans < 3)
      || (scenario.startsWith('spec-revisions') && plans < 2)
      || (scenario === 'review-eight' && plans < 8) || scenario === 'plan-stall' || (scenario === 'plan-pause' && !plans);
    // A rejected plan is written again with other text, except in 'plan-stall', where the Architect changes nothing.
    put('design.md', !rejected ? 'Export the string "hello".'
      : 'Export a greeting.' + (plans && scenario !== 'plan-stall' ? ' Revision ' + plans + '.' : ''));
    if (scenario === 'plan-loop' && plans < 4) put('design.md', 'Draft ' + (plans % 2));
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
    if (scenario === 'spec-retry-twice' || (['spec-retry', 'spec-prose'].includes(scenario) && !seen)
        || (scenario.startsWith('spec-revisions') && (seen % 2 === 0 || (seen === 5 && scenario === 'spec-revisions-stop')))) {
      answer.summary = 'PRIVATE_REVIEW Looks fine overall.';
      if (scenario === 'spec-prose') answer.prose = 'The plan looks good to me. PRIVATE_PROSE';
    }
  } else if (step === 'implement') {
    const attempt = calls.filter(call => call === 'implement').length;
    if (scenario === 'partial-rejected' && attempt === 2 && !previous.includes('instead of the audience')) process.exit(6);
    if (attempt) fs.writeFileSync('../previous', previous);
    const value = scenario === 'partial-rejected' && attempt === 2 ? 'hello again'
      : ['checks', 'browser', 'full-browser', 'nested', 'full-nested', 'full-tap', 'many-assertions', 'test-exception'].includes(scenario) && !attempt ? 'wrong' : ['repair', 'adaptive'].includes(scenario) ? ['world', 'Hello', 'hello'][attempt]
        : scenario === 'review-five' && attempt < 5 ? 'hello ' + attempt : 'hello';
    // In the verification scenarios each round writes other code, so that only the verification guard can stop the task.
    const round = ['verify-vary', 'verify-same', 'verify-until-edited', 'verify-pause', 'reserve', 'spend-notices', 'no-cost'].includes(scenario) ? '// round ' + attempt + '\n' : '';
    fs.writeFileSync('hello.cjs', 'module.exports = ' + JSON.stringify(value) + ';\n' + round);
    if (['check-loop', 'check-vary'].includes(scenario) && attempt < 4) {
      fs.writeFileSync('hello.cjs', 'module.exports = "wrong"; // revision ' + attempt + '\n');
    }
    if (attempt < 2 && ['partial', 'partial-rejected', 'unfinished'].includes(scenario)) {
      if (!attempt) answer.summary = 'Missing greeting test';
      else {
        if (!previous.includes('Open task IDs (excluding verification) 1.1') || !previous.includes('Missing greeting test')) process.exit(3);
        if (scenario !== 'unfinished') put('tasks.md', read('tasks.md').replace('[ ] 1.1', '[x] 1.1'));
      }
    } else put('tasks.md', read('tasks.md').replace('[ ] 1.1', '[x] 1.1'));
    if (scenario === 'untested') answer.summary = 'Implemented.\nNOT_TESTED_V1 Dark mode — no browser here — open the page in dark mode.';
  } else if (step === 'Reviewer') {
    const asked = calls.filter(call => call === 'Reviewer').length;
    if (asked) fs.writeFileSync('../review-previous-' + asked, previous ?? '');
    if (['checks', 'code-checks'].includes(scenario) && !previous.includes('Check 1 exit 0')) process.exit(7);
    if (scenario === 'drift' || (scenario === 'drift-once' && !asked)) fs.appendFileSync('hello.cjs', '// changed during review');
    if (['drift', 'partial-rejected', 'unchanged'].includes(scenario) || (scenario === 'reserve' && !asked)
        || (scenario === 'adaptive' && calls.filter(c => c === 'Reviewer').length < 2)
        || (scenario === 'review-five' && asked < 5)
        || (scenario === 'repair' && !calls.includes('Reviewer')) || (scenario === 'pause-overrun' && !asked)
        || (scenario === 'spend-notices' && asked < 3) || (scenario === 'no-cost' && !asked)) {
      answer.verdict = 'REQUEST CHANGES';
      answer.summary = 'Return the greeting instead of the audience.';
    } else answer.verdict = 'APPROVE';
    if (scenario === 'untested') {
      answer.summary = 'Looks right.\nNOT_TESTED_V1 Real login — no domain here — sign in from a domain machine.\n'
        + 'NOT_TESTED_V1 dark mode — no browser here — open the page in dark mode.';
    }
    // A reply that is no verdict: prose without any result, or a verdict nobody defined.
    const unusable = scenario === 'code-always' || (scenario === 'code-twice' ? asked < 2
      : ['code-prose', 'code-verdict', 'code-checks'].includes(scenario) && !asked);
    if (unusable && scenario === 'code-verdict') answer.verdict = 'MAYBE';
    else if (unusable) answer.prose = 'PRIVATE_PROSE The code looks fine to me.';
  } else process.exit(2);
  const reused = scenario === 'reuse' && step === 'Reviewer';
  // 'reserve' and 'verify-pause' pay $8 for each code review, 'spend-notices' $30, the first code review of 'pause-overrun'
  // and 'approve-overrun' $12 and the first plan review of 'plan-pause' $9.99; the first code review of 'no-cost' and
  // 'no-cost-approve' reports no cost at all; every other call costs a cent.
  const first = !calls.includes(step);
  const cost = step === 'Reviewer' && first && ['no-cost', 'no-cost-approve'].includes(scenario) ? undefined
    : step === 'Reviewer' && ['reserve', 'verify-pause'].includes(scenario) ? 8
    : step === 'Reviewer' && scenario === 'spend-notices' ? 30
    : step === 'Reviewer' && first && ['pause-overrun', 'approve-overrun'].includes(scenario) ? 12
      : step === 'spec-review' && first && scenario === 'plan-pause' ? 9.99 : 0.01;
  console.log(JSON.stringify({
    type: 'result', is_error: false,
    session_id: request.slot ? 'analysis-' + request.slot : 'session-' + (reused ? calls.indexOf('spec-review') : calls.length),
    ...(request.slot && { structured_output: answer }),
    usage: { total_tokens: 12 }, total_cost_usd: cost,
    ...(scenario === 'approve' && role === 'Reviewer' && { permission_denials: [{ tool_name: 'Read', tool_input: { file_path: 'PRIVATE_PATH' } }] }),
    result: answer.prose ?? JSON.stringify(answer),
  }));
}

// `answers` are merged into the preview answers, for example the repairs and verify forecasts of a budget-only task.
export function project(t, scenario, tier = 'Standard', { inDepth = false, ...answers } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'factory cycle '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'project');
  const bin = join(dir, 'node_modules/.bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(cwd, '.agents'), { recursive: true });
  for (const name of ['git', 'sh']) {
    symlinkSync(execFileSync('which', [name], { encoding: 'utf8' }).trim(), join(bin, name));
  }
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync(join(root, 'node_modules/.bin/openspec'), join(bin, 'openspec'));
  installFastNpx(bin);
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
  // 'verify-vary' fails its first four runs, each at another line; 'verify-same' always fails at the same line. A failure
  // location counts only in a *.test.* file of the project, so the forced tests live in forced.test.cjs.
  const forced = {
    'verify-vary': `require('node:test')('vary 1', () => assert.notEqual(runs, 1));
require('node:test')('vary 2', () => assert.notEqual(runs, 2));
require('node:test')('vary 3', () => assert.notEqual(runs, 3));
require('node:test')('vary 4', () => assert.notEqual(runs, 4));`,
    'verify-same': "require('node:test')('same', () => assert.equal(runs, 0));",
    'verify-until-edited': "require('node:test')('same', () => assert.match(fs.readFileSync('hello.cjs', 'utf8'), /fixed by hand/));",
    'many-assertions': "for (let i=0; i<35; i++) require('node:test')('test '+i, () => assert.equal(require('./hello.cjs'), 'hello'));",
    // 'verify-pause' fails its first full verification only.
    'verify-pause': "require('node:test')('pause', () => assert.notEqual(runs, 1));",
  }[scenario];
  if (forced) {
    put('forced.test.cjs', `const fs = require('node:fs');
const assert = require('node:assert/strict');
const runs = fs.readFileSync('../calls', 'utf8').split('\\n').filter(line => line === 'verify').length;
${forced}
`);
  }
  put('check.cjs', `const fs = require('node:fs');
    fs.appendFileSync('../calls', 'verify\\n');
    const assert = require('node:assert/strict');
    require('node:test')('greeting', () => assert.equal(require('./hello.cjs'), 'hello'));
    ${forced ? "require('./forced.test.cjs');" : ''}
    assert.match(fs.readFileSync('openspec/changes/demo/tasks.md', 'utf8'), /- \\[ \\] 1.2/);`);
  if (['checks', 'code-checks', 'check-loop'].includes(scenario)) put('.agents/factory-checks.json', '[["node","check.cjs"]]');
  if (scenario === 'check-vary') {
    put('.agents/factory-checks.json', '[["node","local.cjs"]]');
    put('local.cjs', `const revision = require('node:fs').readFileSync('hello.cjs', 'utf8');
      if (require('./hello.cjs') !== 'hello') process.exit(/revision [01]/.test(revision) ? 1 : 2);`);
  }
  if (scenario.includes('nested') || scenario === 'full-tap') {
    mkdirSync(join(cwd, 'test'));
    const file = scenario === 'full-tap' ? 'test/red.cjs' : 'test/a.test.cjs';
    const assertion = "test('PRIVATE_TITLE', () => require('node:assert').equal(require('../hello.cjs'), 'hello'));";
    put(file, "const test = require('node:test');\n" + (scenario === 'full-tap' ? assertion : "test.describe('parent', () => {" + assertion + "});"));
    const command = ['node', '--test', '--test-reporter=tap', file];
    if (scenario === 'nested') put('.agents/factory-checks.json', JSON.stringify([command]));
    else put('.agents/orchestrator.yaml', 'verifier:\n  test_command: ' + command.join(' ') + '\n');
  }
  if (scenario === 'test-exception' || scenario === 'file-crash') {
    const body = "if (require('./hello.cjs') !== 'hello') throw Error('PRIVATE_LOG')";
    put('error.test.cjs', scenario === 'test-exception'
      ? "require('node:test')('PRIVATE_TITLE', () => { " + body + " });" : "throw Error('PRIVATE_LOG');");
    put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node --test --test-reporter=tap error.test.cjs\n');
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
  // `other` adds environment variables: an operator asks from another shell than the one that ran the task.
  let stderr = '';
  function run(args, input, expected = 0, other = {}) {
    const child = spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), 'factory', ...args], {
      cwd, env: { ...env, ...other }, encoding: 'utf8', input: JSON.stringify(input), timeout: 90000,
    });
    stderr = child.stderr;
    assert.equal(child.status, expected, [args.join(' '), child.error, child.stderr, child.stdout, calls()].join('\n'));
    if (args[0] === 'verify' && expected === 1) {
      assert.match(child.stderr, /Use factory prompt --continue for automatic review/);
      return;
    }
    return JSON.parse(child.stdout);
  }
  // Plain text output, for example the live view of factory status NAME --live.
  function text(args) {
    const child = spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), 'factory', ...args], {
      cwd, env, encoding: 'utf8', timeout: 90000,
    });
    assert.equal(child.status, 0, [args.join(' '), child.stderr, child.stdout].join('\n'));
    return child.stdout;
  }
  const prompt = ['prompt', '--json'];
  let preview = run(prompt, { name: 'demo', description: 'Add a greeting module', answers: { mode: 'auto', tier, ...(inDepth && { risk: 'high' }), ...(scenario === 'partial-rejected' && { repairs: 1 }), ...answers } });
  if (inDepth) {
    assert.equal(preview.phase, 'analysis-decision');
    preview = run(prompt, { ...preview.request, analysisDecision: { answer: 'yes', offerDigest: preview.offer.offerDigest } });
  }
  assert.equal(preview.phase, 'preview');
  assert.equal(preview.preview.tier, tier);
  assert.equal(preview.preview.cycle, 1);
  assert.deepEqual(calls(), []);
  // `flags` adds options such as --progress, whose lines go to stderr (see `stderr`, the stderr of the last run).
  const approve = (code, flags = []) => run([...prompt, ...flags], { ...preview.request, confirm: preview.confirmation }, code);
  const resume = (code, flags = []) => run([...prompt, '--continue', 'demo', ...flags], undefined, code);
  // The operator raises the USD ceiling of a paused task (an amount or unlimited) and the same command continues.
  const raise = (amount, code, flags = []) => run([...prompt, '--continue', 'demo', '--raise-ceiling', String(amount), ...flags], undefined, code);
  // The operator states the USD cost of the call that reported none, and the same command continues.
  const estimate = (amount, code) => run([...prompt, '--continue', 'demo', '--unmeasured-cost', String(amount)], undefined, code);
  return { approve, calls, read, run, text, resume, raise, estimate, put, cwd, env, git, stderr: () => stderr, previous: () => readFileSync(join(dir, 'previous'), 'utf8'),
    outside: file => readFileSync(join(dir, file), 'utf8') };
}

export const failureRows = p => readFileSync(join(p.cwd, '.agents/factory/failures/demo.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
export const checkpointOf = p => JSON.parse(readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8'));
