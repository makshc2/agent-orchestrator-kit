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
    if (scenario === 'untested') answer.summary = 'Implemented.\nNOT_TESTED_V1 Dark mode — no browser here — open the page in dark mode.';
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
  console.log(JSON.stringify({
    type: 'result', is_error: false,
    session_id: 'session-' + (reused ? calls.indexOf('spec-review') : calls.length),
    usage: { total_tokens: 12 }, total_cost_usd: scenario === 'reserve' && step === 'Reviewer' ? 8 : 0.01,
    ...(scenario === 'approve' && role === 'Reviewer' && { permission_denials: [{ tool_name: 'Read', tool_input: { file_path: 'PRIVATE_PATH' } }] }),
    result: answer.prose ?? JSON.stringify(answer),
  }));
}

export function project(t, scenario, tier = 'Standard') {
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
  // `other` adds environment variables: an operator asks from another shell than the one that ran the task.
  function run(args, input, expected = 0, other = {}) {
    const child = spawnSync(process.execPath, [join(root, 'bin/agent-orchestrator.js'), 'factory', ...args], {
      cwd, env: { ...env, ...other }, encoding: 'utf8', input: JSON.stringify(input), timeout: 90000,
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
  return { approve, calls, read, run, resume, put, cwd, git, previous: () => readFileSync(join(dir, 'previous'), 'utf8'),
    outside: file => readFileSync(join(dir, file), 'utf8') };
}

export const failureRows = p => readFileSync(join(p.cwd, '.agents/factory/failures/demo.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
export const checkpointOf = p => JSON.parse(readFileSync(join(p.cwd, '.agents/factory/agents/demo.json'), 'utf8'));
