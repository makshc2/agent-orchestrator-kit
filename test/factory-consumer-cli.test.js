import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

test('offline packed Factory operates in a separate consumer without kit sources', t => {
  const dir = mkdtempSync(join(tmpdir(), 'factory consumer '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'consumer');
  mkdirSync(cwd);
  const env = {
    ...process.env, npm_config_cache: join(dir, 'cache'), npm_config_offline: 'true',
    npm_config_audit: 'false', npm_config_fund: 'false', npm_config_loglevel: 'error',
    OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  };
  function run(cmd, args, status = 0, at = cwd) {
    const child = spawnSync(cmd, args, { cwd: at, env, encoding: 'utf8', timeout: 60000 });
    assert.equal(child.status, status, [args.join(' '), child.error, child.stderr, child.stdout].join('\n'));
    return child.stdout;
  }
  const tarballs = [root, join(root, 'node_modules/commander'), join(root, 'node_modules/picocolors')]
    .map(path => join(dir, run('npm', ['pack', '--ignore-scripts', path], 0, dir).trim()));
  run('npm', ['install', '--no-save', '--ignore-scripts', '--prefix', dir, ...tarballs], 0, dir);
  const entry = join(dir, 'node_modules/agent-orchestrator-kit/bin/agent-orchestrator.js');
  const cli = (args, status) => run(process.execPath, [entry, ...args], status);
  run('git', ['init', '-q']);
  const help = cli(['factory', '--help']);
  for (const op of ['intake', 'start', 'verify', 'resume', 'report', 'status', 'watch', 'run', 'pause', 'stop']) assert.ok(help.includes(op), help);
  const footer = 'For new task budgets, calculated token and time targets are advisory by default. Explicit caps still apply.';
  assert.ok(!help.includes(footer));
  const runHelp = cli(['factory', 'run', '--help']);
  assert.equal(runHelp.split(footer).length - 1, 1);
  assert.equal(runHelp.trimEnd().split(/\r?\n/).at(-1), footer);
  assert.match(help, /budget-check <name>/);
  const diagnosis = ['factory', 'budget-check'];
  const files = readdirSync(cwd, { recursive: true }).sort();
  assert.equal(cli([...diagnosis, 'demo']), '{"status":"ineligible","tokens":null,"difference":null}\n');
  for (const args of [['archive'], ['../demo'], [], ['demo', 'extra'], ['demo', '--write']]) {
    const child = spawnSync(process.execPath, [entry, ...diagnosis, ...args], { cwd, env, encoding: 'utf8', timeout: 10000 });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, args.length === 1 ? /Factory \(invalid name\)/ : /Factory \(command not run\)/);
  }
  assert.deepEqual(readdirSync(cwd, { recursive: true }).sort(), files);
  const kit = join(dir, 'node_modules/agent-orchestrator-kit');
  const snapshot = () => readdirSync(kit, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile()).map(file => {
      const path = join(file.parentPath ?? file.path, file.name);
      return [path, readFileSync(path, 'base64')];
    });
  const before = snapshot();
  const put = (path, value) => writeFileSync(join(cwd, path), value);
  const factory = (args, status) => cli(['factory', ...args], status);
  const result = (args, status) => JSON.parse(factory(args, status));
  const change = 'openspec/changes/demo';
  const state = '.agents/factory/workflows/demo.json';
  const ticket = (extra = {}) => put('request.json', JSON.stringify({
    ticket: 'PRIVATE', budget: 3, files: 2, quick: false, local: true, knownCheck: true, highRisk: false, ...extra,
  }));
  const counter = join(dir, 'count');
  const count = () => existsSync(counter) ? readFileSync(counter, 'utf8').length : 0;
  const tasks = '- [ ] 1.1 Greeting\n  Files: hello.js\n  Do: Print hello.\n  Done-when: Output is hello.\n';
  for (const path of ['bin', '.agents', change + '/specs/demo']) mkdirSync(join(cwd, path), { recursive: true });
  // Only OpenSpec is supplied by the checkout. The kit under test must come from the tarball.
  symlinkSync(join(root, 'node_modules/.bin/openspec'), join(dir, 'node_modules/.bin/openspec'));
  put('bin/agent-orchestrator.js', "require('node:fs').writeFileSync('decoy', 'hit'); process.exit(2)");
  put('.gitignore', '*.log');
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node check.cjs\n');
  put('check.cjs', "const fs=require('node:fs'); fs.appendFileSync('../count','x'); if(fs.existsSync('../fail')) process.exit(1)");
  put('hello.js', '');
  put(change + '/tasks.md', tasks);
  put(change + '/proposal.md', '## Why\nGreet users.\n## What Changes\nPrint hello.\n## Capabilities\nGreeting.\n## Impact\nCLI.\n## Non-goals\nFlags.\n## Acceptance criteria\nPrint hello.');
  put(change + '/design.md', 'One greeting.');
  put(change + '/specs/demo/spec.md', '## ADDED Requirements\n### Requirement: Greeting\nThe CLI SHALL print hello.\n#### Scenario: Default\n- **WHEN** invoked\n- **THEN** hello appears\n');
  put(change + '/apply-notes.md', 'Test greetings.');
  ticket();
  run('git', ['add', '.']);
  run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture']);
  const input = '../links.json';
  put(input, JSON.stringify({ version: 1, change: 'demo', links: [], findings: [] }));
  for (const flags of [[], ['--input', input]]) {
    const report = ['report', 'demo', ...flags];
    const hooks = ['hooks', 'report', '--change', 'demo', ...flags];
    const json = cli([...hooks, '--json']);
    assert.equal(factory([...report, '--json']), json);
    const { checks } = JSON.parse(json);
    const count = (...statuses) => checks.filter(check => statuses.includes(check.status)).length;
    const summary = `Checks: ${count('PASS')} passed, ${count('FAIL', 'TIMEOUT')} failed, ${count('SKIPPED', 'STALE', 'UNAVAILABLE')} unavailable`;
    const markdown = cli(hooks);
    const heading = '## Current checks\n\n';
    assert.ok(markdown.includes(heading));
    assert.doesNotMatch(markdown, /^Checks:/m);
    assert.equal(factory(report), markdown.replace(heading, `${heading}${summary}\n\n`));
  }
  put(input, '{');
  for (const args of [['factory', 'report', 'demo'], ['hooks', 'report', '--change', 'demo']]) {
    assert.equal(cli([...args, '--input', input], 1), '');
  }
  for (const args of [['intake', '../bad', 'request.json'], ['resume', 'demo', 'extra'],
    ['start', 'demo', '--reviewed'], ['verify', 'demo', 'extra'], ['report', 'demo', '--other']]) {
    factory(args, 1);
  }
  assert.match(factory(['status', 'demo']), /^Factory demo: STOPPED \(nothing is running\) \| phase: none .*factory intake demo FILE\.json\n$/);
  factory(['pause', 'demo'], 1);
  assert.equal(run('git', ['status', '--porcelain']), '');
  assert.ok(!existsSync(join(cwd, '.agents/factory')));
  assert.equal(count(), 0);
  put('.gitignore', '*.log\n.agents/factory/\n!.agents/factory/\n');
  factory(['intake', 'demo', 'request.json'], 1);
  assert.ok(!existsSync(join(cwd, state)));
  put('.gitignore', '*.log');
  ticket({ quick: true });
  assert.equal(result(['intake', 'demo', 'request.json']).next, '/opsx:quick demo');
  ticket();
  assert.equal(result(['intake', 'demo', 'request.json']).tier, 'Standard');
  assert.equal(readFileSync(join(cwd, '.gitignore'), 'utf8'), '*.log\n.agents/factory/\n');
  factory(['start', 'demo'], 1);
  assert.equal(count(), 0);
  put('../adapter.mjs', "console.log(JSON.stringify({ agent: 'planner', summary: 'PRIVATE plan', tokens: 1, costMicros: 1 }))");
  put('../limits.json', '{"repairs":1}');
  const planned = result(['run', 'demo', '--adapter', '../adapter.mjs', '--limits', '../limits.json']);
  assert.deepEqual([planned.phase, planned.operator.phase, planned.operator.running], ['review', 'agents:review', false]);
  assert.ok(!JSON.stringify(planned).includes('PRIVATE'));
  const refused = result(['run', 'demo', '--adapter', '../missing.mjs', '--limits', '../limits.json'], 1);
  assert.deepEqual([refused.phase, refused.operator.phase], ['blocked', 'agents:review']);
  put(change + '/review.md', 'Verdict: APPROVE\n## Previous findings\nnone\n');
  assert.equal(result(['stop', 'demo']).hold, 'stop');
  factory(['start', 'demo'], 1);
  assert.equal(JSON.parse(factory(['status', 'demo', '--json'])).hold, 'stop');
  assert.match(result(['resume', 'demo']).operator.operatorAction,
    /^\/opsx:review demo, then npx agent-orchestrator-kit factory run demo --adapter ADAPTER\.mjs --limits LIMITS\.json /);
  assert.equal(result(['start', 'demo']).phase, 'apply');
  for (const file of [state, '.agents/factory/demo.json', '.agents/factory/holds/demo.json', '.agents/factory/running/demo.json']) {
    run('git', ['check-ignore', file]);
  }
  const verified = result(['verify', 'demo']);
  assert.equal(verified.phase, 'verified');
  assert.deepEqual([verified.operator.running, verified.operator.phase, verified.operator.operatorAction],
    [false, 'verified', 'Complete the remaining tasks, then npx agent-orchestrator-kit factory resume demo']);
  assert.match(verified.next, /npx agent-orchestrator-kit factory resume demo/);
  put(change + '/tasks.md', tasks.replace('[ ]', '[x]'));
  assert.equal(result(['resume', 'demo']).phase, 'human-pr');
  put('hello.js', 'console.log("hello")');
  assert.equal(result(['resume', 'demo'], 1).phase, 'inspect');
  assert.equal(count(), 1);
  put(change + '/tasks.md', tasks);
  ticket({ highRisk: true });
  assert.equal(result(['intake', 'demo', 'request.json']).tier, 'Strict');
  assert.equal(result(['start', 'demo']).phase, 'apply');
  factory(['verify', 'demo'], 1);
  assert.equal(count(), 1);
  put('../fail', 'yes');
  assert.equal(result(['verify', 'demo', '--reviewed'], 1).phase, 'failed');
  const retry = result(['resume', 'demo']);
  assert.equal(retry.phase, 'retry');
  assert.match(retry.next, /npx agent-orchestrator-kit factory verify demo --reviewed/);
  assert.equal(count(), 2);
  assert.equal(result(['verify', 'demo', '--reviewed'], 1).phase, 'failed');
  assert.equal(result(['resume', 'demo'], 1).phase, 'exhausted');
  assert.equal(result(['verify', 'demo', '--reviewed'], 1).phase, 'exhausted');
  assert.equal(count(), 3);

  ticket();
  cpSync(join(cwd, change), join(cwd, 'openspec/changes/routed'), { recursive: true });
  assert.equal(result(['intake', 'routed', 'request.json']).tier, 'Standard');
  const local = { provider: 'grok', adapter: './direct.mjs' };
  put('../providers.json', JSON.stringify({ Architect: local, Implementer: local, Reviewer: local }));
  put('../direct.mjs', `
    import fs from 'node:fs';
    const { name, role } = JSON.parse(fs.readFileSync(0, 'utf8'));
    fs.appendFileSync('../provider-calls', name + '/' + role);
    console.log(JSON.stringify({ agent: 'PRIVATE session', summary: 'PRIVATE plan', tokens: 7, costMicros: 9 }));
  `);
  const command = ['run', 'routed', '--limits', '../limits.json'];
  const providers = ['--providers', '../providers.json'];
  for (const flags of [[], [...providers, '--adapter', '../direct.mjs']]) {
    assert.equal(factory([...command, ...flags], 1), '');
    assert.ok(!existsSync(join(dir, 'provider-calls')));
  }
  const routed = result([...command, ...providers]);
  assert.equal(routed.phase, 'review');
  assert.deepEqual(routed.usage, { tokens: 7, costMicros: 9 });
  assert.match(routed.operator.operatorAction, /factory run routed --providers PROVIDERS\.json --limits LIMITS\.json/);
  assert.doesNotMatch(JSON.stringify(routed), /PRIVATE|direct\.mjs/);
  assert.equal(readFileSync(join(dir, 'provider-calls'), 'utf8'), 'routed/Architect');

  // A real installed command and a local adapter exercise both sides of one reservation.
  const base = { tokens: 80, timeMs: 60000, repairs: 2, verify: 1 };
  const executors = { Architect: 'adapter', Implementer: 'adapter', Reviewer: 'adapter' };
  ticket({ taskBudget: { mode: 'hard', profile: { executors, Standard: base, Strict: base }, global: { ...base, tokens: 100 } } });
  assert.ok(existsSync(join(kit, 'docs/factory-task-budget.md')));
  cpSync(join(cwd, change), join(cwd, 'openspec/changes/capped'), { recursive: true });
  const preview = result(['triage', 'capped', 'request.json']);
  assert.equal(preview.saved, false);
  assert.deepEqual(preview.taskBudget.limits, base);
  assert.deepEqual(result(['intake', 'capped', 'request.json']).taskBudget, preview.taskBudget);
  assert.equal(result(['status', 'capped', '--json']).taskBudget.state, 'provisional');
  put('../cap.json', '{"tokens":100,"repairs":1,"reviewerReserve":{"tokens":30}}');
  put('../capped.mjs', `
    import fs from 'node:fs';
    import { spawnSync } from 'node:child_process';
    const { remaining, name } = JSON.parse(fs.readFileSync(0));
    fs.appendFileSync('../budget-calls', JSON.stringify(remaining));
    for (const [action, ...flags] of [['status','--json'], ['watch','--interval','0.02','--timeout','0.01']]) {
      const cli = spawnSync(process.execPath, [${JSON.stringify(entry)}, 'factory', action, name, '--live', ...flags],
        { encoding: 'utf8', timeout: 5000 });
      fs.writeFileSync('../during-' + action, cli.stdout);
    }
    console.log(JSON.stringify({ agent: 'PRIVATE', summary: 'PRIVATE', tokens: 55, costMicros: null }));
  `);
  const capped = ['run', 'capped', '--limits', '../cap.json', '--adapter', '../capped.mjs'];
  assert.equal(result(capped, 1).phase, 'budget');
  const during = JSON.parse(readFileSync(join(dir, 'during-status')));
  assert.equal(during.live.budget.tokens.remaining, 50);
  if (existsSync('/proc/self/stat')) {
    assert.equal(during.taskBudget.state, 'pending');
    assert.match(readFileSync(join(dir, 'during-watch'), 'utf8'), /task budget pending/);
  }
  assert.doesNotMatch(JSON.stringify(during), /PRIVATE|charges|snapshotHash/);
  const stopped = result(['status', 'capped', '--json', '--live']);
  assert.deepEqual(stopped.taskBudget.tokens, { cap: 80, used: 55, remaining: 25 });
  assert.equal(stopped.live.budget.tokens.remaining, 0);
  assert.equal(stopped.taskBudget.verify.remaining, 1);
  assert.equal(stopped.taskBudget.repairs.remaining, 1);
  assert.ok(stopped.taskBudget.timeMs.used > 0);
  assert.match(factory(['status', 'capped', '--live']), /task budget recorded/);
  assert.equal(result(capped, 1).phase, 'budget');
  assert.equal(result([...capped, '--raise-tokens', '100']).phase, 'review');
  const recovered = result(['status', 'capped', '--json']);
  assert.deepEqual(recovered.taskBudget.tokens, { cap: 100, used: 55, remaining: 45 });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'budget-calls'))), { tokens: 50, repairs: 1 });
  assert.ok(!existsSync(join(cwd, 'decoy')));
  assert.deepEqual(snapshot(), before);
});
