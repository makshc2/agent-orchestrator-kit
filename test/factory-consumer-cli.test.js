import test from 'node:test';
import { statusReply } from './fixtures/factory-auth.js';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLANNING_REPAIRS } from '../scripts/factory-retries.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('offline packed Factory operates in a separate consumer without kit sources', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'factory consumer '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'consumer');
  mkdirSync(cwd);
  // `npm publish` and `npm publish --dry-run` run `npm test` with their own npm settings in the environment, and
  // a nested `npm pack` obeys them: `npm_config_dry_run=true` packs nothing, so the install finds no tarball. The
  // test starts from such an environment on purpose and gives the consumer a clean npm one.
  const launched = { ...process.env, npm_command: 'publish', npm_lifecycle_event: 'prepublishOnly', npm_config_dry_run: 'true' };
  const clean = Object.fromEntries(Object.entries(launched).filter(([key]) => !/^npm_/i.test(key)));
  const env = {
    ...clean, npm_config_cache: join(dir, 'cache'), npm_config_offline: 'true',
    npm_config_audit: 'false', npm_config_fund: 'false', npm_config_loglevel: 'error',
    OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1', HOME: join(dir, 'home'), CODEX_HOME: join(dir, 'offline-codex'),
  };
  mkdirSync(env.HOME);
  delete env.CODEX_THREAD_ID;
  delete env.CODEX_SESSION_ID;
  delete env.CODEX_API_KEY;
  delete env.FACTORY_PROVIDER_TIMEOUT_MS;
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
  for (const op of ['prompt', 'ceiling', 'intake', 'start', 'verify', 'resume', 'report', 'status', 'watch', 'run', 'pause', 'stop']) assert.ok(help.includes(op), help);
  const first = spawnSync(process.execPath, [entry, 'factory', 'prompt', '--json'], {
    cwd, env, input: JSON.stringify({ description: 'Fix typo' }), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout).choices, ['auto', 'guided']);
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
  const readme = readFileSync(join(kit, 'README.md'), 'utf8');
  assert.ok(Buffer.byteLength(readme) <= 64 * 1024, 'Keep the npm README within the registry preview');
  assert.match(readme, /agent-orchestrator-kit factory prompt/);
  for (const [, link] of readme.matchAll(/\]\((docs\/[^)#]+|LICENSE|CHANGELOG\.md)(?:#[^)]*)?\)/g)) {
    assert.ok(existsSync(join(kit, link)), 'Missing packaged README target ' + link);
  }
  const instructions = readFileSync(join(kit, 'templates/.agents/commands/factory-prompt.md'), 'utf8');
  for (const field of ['offer.phasePlans.ordinary', 'offer.phasePlans.enhanced', 'preview.phasePlan.rows', 'preview.codexProjection', 'retryMicros']) {
    assert.ok(instructions.includes(field), 'Installed chat must disclose ' + field);
  }
  assert.match(instructions, /Only after approval.*factory prompt --json --progress.*background session.*literal stdin.*factory prompt --continue NAME --json --progress.*stderr.*factory status NAME --live --json.*every two seconds.*running=false.*single final stdout JSON/s);
  assert.match(instructions, /session is lost, stop polling.*Never restart/s);
  assert.ok(existsSync(join(kit, 'scripts/factory-phase-models.mjs')));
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
  assert.deepEqual(JSON.parse(factory(['status', '--json'], 1)), { error: 'no-active-task' });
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
  put('../adapter.mjs', statusReply.adapter + "console.log(JSON.stringify({ agent: 'planner', summary: 'PRIVATE plan', tokens: 1, costMicros: 1 }))");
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
  const selected = result(['status', '--live', '--json']);
  const named = result(['status', 'demo', '--live', '--json']);
  // Separate CLI processes sample the clock at different instants.
  assert.ok(selected.live.call.sinceLastEventMs >= 0);
  assert.ok(named.live.call.sinceLastEventMs >= selected.live.call.sinceLastEventMs);
  selected.live.call.sinceLastEventMs = named.live.call.sinceLastEventMs;
  assert.deepEqual(selected, named);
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
  put('../direct.mjs', `${statusReply.adapter}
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
  put('../capped.mjs', `${statusReply.adapter}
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

  // Exercise the chat entrypoint and real plan/review gates from the installed tarball.
  env.XDG_CONFIG_HOME = join(dir, 'config');
  rmSync(join(dir, 'fail'));
  // Give the preview and login checks only the local provider doubles.
  const tools = join(dir, 'tools');
  mkdirSync(tools);
  for (const tool of ['node', 'npm', 'npx', 'sh', 'git']) {
    const path = env.PATH.split(':').map(bin => join(bin, tool)).find(existsSync);
    symlinkSync(path, join(tools, tool));
  }
  env.PATH = join(cwd, 'bin') + ':' + tools;
  const cycleTasks = tasks + '- [ ] 1.2 [factory-verify] Run full verification\n  Files: check.cjs\n  Do: Run node check.cjs.\n  Done-when: Exit code is zero.\n';
  const reviewSummary = '1.1 | ✓ | Greeting is specified\n1.2 | ✓ | Verification is executable';
  const cycleReply = `
    const operation = req.operation ?? req.role ?? req.slot;
    const spec = operation === 'spec-review';
    if (operation === 'plan') {
      fs.cpSync('openspec/changes/demo', req.changeDir, { recursive: true });
      fs.rmSync(req.changeDir + '/review.md');
      fs.rmSync(req.changeDir + '/apply-notes.md');
      fs.writeFileSync(req.changeDir + '/tasks.md', ${JSON.stringify(cycleTasks)});
    }
    if (operation === 'implement') {
      const tasks = req.changeDir + '/tasks.md';
      fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace('[ ]', '[x]'));
    }
    const summary = spec ? ${JSON.stringify(reviewSummary)} : 'done';
    const verdict = req.role === 'Reviewer' ? 'APPROVE' : undefined;
  `;
  const calls = name => readFileSync(join(dir, 'chat-calls'), 'utf8').trim().split('\n')
    .map(JSON.parse).filter(row => row[0] === name);
  const cycle = ['plan', 'spec-review', 'implement', 'Reviewer'];
  function checkCycle(name, output, before) {
    assert.equal(output.phase, 'human-pr', JSON.stringify(output));
    assert.equal(count(), before + 1);
    const folder = join(cwd, 'openspec/changes', name);
    assert.equal(readFileSync(join(folder, 'tasks.md'), 'utf8'), cycleTasks.replaceAll('[ ]', '[x]'));
    assert.ok(readFileSync(join(folder, 'review.md'), 'utf8').includes(reviewSummary));
    assert.equal(readFileSync(join(folder, 'apply-notes.md'), 'utf8').trim(), reviewSummary);
  }
  writeFileSync(join(cwd, 'bin/claude'), `#!/usr/bin/env node
    ${statusReply.claude}
    const fs = require('node:fs');
    const req = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').pop());
    ${cycleReply}
    fs.appendFileSync('../chat-calls', JSON.stringify([req.name, operation, req.proposals])+'\\n');
    console.log(JSON.stringify({ type: 'result', is_error: false, session_id: 'session-' + operation,
      total_cost_usd: 0.25, result: JSON.stringify({summary, verdict}) }));
  `, { mode: 0o700 });
  function chat(data, preload = []) {
    const child = spawnSync(process.execPath, [...preload, entry, 'factory', 'prompt', '--json'], {
      cwd, env, input: JSON.stringify(data), encoding: 'utf8', timeout: 90000,
    });
    assert.equal(child.status, 0, child.stderr + child.stdout);
    assert.equal(child.stderr, '');
    return JSON.parse(child.stdout);
  }
  // Reuse the packed Standard, Strict and design runs below to exercise separate CLI processes.
  function begin(name, description, language) {
    const first = chat({ name, description });
    assert.equal(first.request.language, language);
    assert.equal(first.field, 'mode');
    return { ...first.request, answers: { mode: 'auto' } };
  }
  function checkLanguage(name, language, title) {
    assert.equal(result(['status', name, '--json']).workflow.language, language);
    assert.ok(factory(['report', name]).includes(title));
  }
  const legacy = '.agents/factory/workflows/legacy-language.json';
  put(legacy, JSON.stringify({ identity: 'description:Dodaj wyszukiwanie', tier: 'Standard', phase: 'proposal' }));
  const beforeRead = readFileSync(join(cwd, legacy));
  assert.equal(result(['status', 'legacy-language', '--json']).workflow.language, undefined);
  assert.deepEqual(readFileSync(join(cwd, legacy)), beforeRead);
  const prompt = chat(begin('chat-demo', 'Add a greeting', 'en'));
  assert.equal(prompt.preview.executors.Architect, 'claude');
  assert.equal(prompt.preview.cycle, 1);
  const beforeChat = count();
  const completed = chat({ ...prompt.request, confirm: prompt.confirmation });
  checkCycle('chat-demo', completed, beforeChat);
  assert.equal(completed.usd.spentUsd, 1);
  assert.equal(result(['prompt', '--continue', 'chat-demo', '--json']).phase, 'human-pr');
  assert.equal(count(), beforeChat + 1);
  assert.deepEqual(calls('chat-demo').map(row => row[1]), cycle);
  checkLanguage('chat-demo', 'en', 'PR evidence');
  for (const answer of ['yes', 'no']) {
    const name = 'strict-' + answer;
    const quote = chat(begin(name, 'Міграція бази даних', 'uk'));
    assert.equal(quote.phase, 'analysis-decision');
    assert.equal(quote.confirmation, undefined);
    const plan = chat({ ...quote.request, analysisDecision: { offerDigest: quote.offer.offerDigest, answer } });
    assert.equal(plan.phase, 'preview');
    assert.deepEqual(calls(name), []);
    const beforeStrict = count();
    const complete = chat({ ...plan.request, confirm: plan.confirmation });
    checkCycle(name, complete, beforeStrict);
    assert.equal(complete.usd.spentUsd, answer === 'yes' ? 1.75 : 1);
    const events = calls(name);
    assert.deepEqual(events.slice(0, -4).map(row => row[1]).sort(), answer === 'yes' ? [1, 2, 3] : []);
    assert.deepEqual(events.slice(-4).map(row => row[1]), cycle);
    assert.deepEqual(events.at(-4)[2], answer === 'yes' ? ['done', 'done', 'done'] : null);
    const status = result(['status', name, '--json']);
    assert.deepEqual(status.agents.analysis, complete.analysis);
    assert.equal(status.taskBudget.usd.spentUsd, complete.usd.spentUsd);
    if (answer === 'yes') assert.equal(complete.analysis.slots.length, 3);
    checkLanguage(name, 'uk', 'Докази для PR');
  }
  // The packed CLI, including its Figma client, must run offline without any host MCP integration.
  put('figma-offline.cjs', `
    const fs = require('node:fs');
    global.fetch = async (address, options) => {
      const url = new URL(address);
      fs.appendFileSync('figma-requests', url.pathname + '\\n');
      if (url.hostname === 's3-alpha.figma.com' && !options.headers) {
        return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64'));
      }
      if (options.headers?.['X-Figma-Token'] !== 'figd_offline' || url.searchParams.get('ids') !== '1:2') throw Error();
      return new Response(JSON.stringify(url.pathname.endsWith('/nodes')
        ? { nodes: { '1:2': { document: { type: 'FRAME', id: '1:2', name: 'Demo' } } } }
        : { images: { '1:2': 'https://s3-alpha.figma.com/demo.png' } }));
    };
  `);
  const designChat = data => chat(data, ['--require', './figma-offline.cjs']);
  put('.agents/figma.local.env', 'FIGMA_ACCESS_TOKEN=figd_offline\n');
  const ui = designChat(begin('ui-demo', 'Dodaj przycisk https://www.figma.com/design/Demo/Screen?node-id=1-2', 'pl'));
  assert.equal(ui.preview.design.source, 'figma');
  assert.ok(!existsSync(join(cwd, 'figma-requests')));
  const beforeUi = count();
  const uiPlanned = designChat({ ...ui.request, confirm: ui.confirmation });
  checkCycle('ui-demo', uiPlanned, beforeUi);
  assert.ok(existsSync(join(cwd, uiPlanned.design.brief)));
  assert.equal(readFileSync(join(cwd, 'figma-requests'), 'utf8'), '/v1/files/Demo/nodes\n/v1/images/Demo\n/demo.png\n');
  rmSync(join(cwd, '.agents/figma.local.env'));
  checkLanguage('ui-demo', 'pl', 'Dowody do PR');
  // Session detection orders providers. The selected phase models come from the local catalog.
  env.CODEX_THREAD_ID = 'offline-fixture';
  mkdirSync(join(env.CODEX_HOME, 'sessions'), { recursive: true });
  writeFileSync(join(env.CODEX_HOME, 'sessions/rollout-offline-fixture.jsonl'), [
    { type: 'session_meta', payload: { id: 'offline-fixture' } },
    { type: 'turn_context', payload: { model: 'gpt-6.3-astra' } },
  ].map(row => JSON.stringify(row)).join('\n'));
  const catalog = join(env.CODEX_HOME, 'models_cache.json');
  writeFileSync(catalog, JSON.stringify({ models: ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra'].map(slug =>
    ({ slug, visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high'].map(effort => ({ effort })) })) }));
  writeFileSync(join(cwd, 'bin/codex'), `#!/usr/bin/env node
    ${statusReply.codex}
    const fs = require('node:fs');
    const req = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').pop());
    const arg = flag => process.argv[process.argv.indexOf(flag) + 1];
    fs.appendFileSync('../codex-calls', JSON.stringify([req.role, arg('--model'), arg('-c')]) + '\\n');
    if (req.role === 'Quick' || req.role === 'Architect') {
      fs.writeFileSync('../' + req.name + '-ready', '');
      const deadline = Date.now() + 20000;
      while (!fs.existsSync('../' + req.name + '-release') && Date.now() < deadline) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      }
    }
    ${cycleReply}
    fs.writeFileSync(arg('--output-last-message'), JSON.stringify({ summary: spec ? summary : 'PRIVATE answer', verdict }));
    console.log(JSON.stringify({ type: 'thread.started', thread_id: 'PRIVATE-' + operation }));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 5, cached_input_tokens: 2, output_tokens: 2 } }));
  `, { mode: 0o700 });
  const codexPlan = chat({ name: 'codex-preview', description: 'Add a PRIVATE greeting', answers: { mode: 'auto' } });
  const quickPlan = chat({ name: 'codex-quick', description: 'Fix PRIVATE typo in hello.js', answers: { mode: 'auto' } });
  assert.equal(codexPlan.preview.executors.Architect, 'codex');
  assert.equal(codexPlan.preview.phasePlan.rows[0].model, 'gpt-6.1-terra');
  assert.equal(quickPlan.preview.phasePlan.rows[0].model, 'gpt-6-luna');
  assert.ok(!existsSync(join(dir, 'codex-calls')));

  function follow(args, input) {
    const child = spawn(process.execPath, [entry, 'factory', ...args], { cwd, env, timeout: 90000 });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    let stderr = '';
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.end(input);
    const closed = new Promise(resolve => child.on('close', resolve));
    async function until(ready) {
      const deadline = Date.now() + 15000;
      while (!ready(output) && child.exitCode === null && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.ok(ready(output), args.join(' ') + '\n' + output);
    }
    return { until, closed, text: () => output, stderr: () => stderr };
  }
  async function observe(plan) {
    const { name } = plan.request;
    const { rows } = plan.preview.phasePlan;
    const first = rows[0];
    const quick = first.phase === 'quick';
    const inspect = () => result(['status', name, '--json', '--live']);
    const beforeCodex = count();
    const run = follow(['prompt', '--json', '--progress'], JSON.stringify({ ...plan.request, confirm: plan.confirmation }));
    let watch;
    try {
      await run.until(() => existsSync(join(dir, name + '-ready')));
      const pending = inspect();
      if (quick) {
        assert.equal(pending.agents, null);
        assert.equal(pending.taskBudget, undefined);
        assert.equal(pending.live.state, 'absent');
        assert.ok(!existsSync(join(cwd, '.agents/factory/events', name + '.json')));
      }
      if (existsSync('/proc/self/stat')) {
        assert.equal(pending.live.codexEstimate.phases[0].state, 'pending');
        assert.equal(pending.live.codexEstimate.estimatedMicros, null);
        const plain = result(['status', name, '--json']);
        assert.deepEqual((quick ? plain.quickCall : plain.agents).codexEstimate, pending.live.codexEstimate);
        assert.match(factory(['status', name]), /incurred estimate: pending/);
        assert.match(factory(['status', name, '--live']), /incurred estimate: pending/);
        watch = follow(['watch', name, '--live', '--interval', '0.05', '--timeout', '60']);
        await watch.until(output => output.includes('incurred estimate: pending'));
      }
    } finally {
      put('../' + name + '-release', '');
    }
    assert.equal(await run.closed, 0, run.text());
    if (quick) assert.equal(run.stderr(), '');
    else {
      checkCycle(name, JSON.parse(run.text()), beforeCodex);
      assert.match(run.stderr(), /Codex.*base .*with retries .*Planning.*Plan review.*Implementation.*Code review.*Verification/s);
      assert.doesNotMatch(run.stderr(), /PRIVATE/);
    }
    assert.ok(!run.text().includes(first.model), 'Launch output must leave selection details to status');
    if (watch) {
      assert.equal(await watch.closed, 0, watch.text());
      assert.match(watch.text(), /incurred estimate: pending.*incurred estimate: charged/s);
      assert.doesNotMatch(watch.text(), /PRIVATE|offline-fixture/);
    }
    const finished = inspect();
    const estimate = (quick ? finished.quickCall : finished.agents).codexEstimate;
    assert.deepEqual(finished.live.codexEstimate, estimate);
    assert.deepEqual(estimate.phases[0], { ...first, state: 'charged', calls: 1, estimatedMicros: quick ? 2 : 14 });
    assert.deepEqual(estimate.phases.filter(row => row.state === 'charged').map(row => row.phase),
      quick ? ['quick'] : ['architect', 'spec-review', 'implementation', 'review']);
    assert.ok(estimate.phases.filter(row => row.state !== 'charged').every(row => row.state === 'unused' && row.estimatedMicros === null));
    for (const flags of [[], ['--live']]) {
      const text = factory(['status', name, ...flags]);
      assert.ok(text.includes(first.model) && text.includes(first.effort) && text.includes(first.reason));
      assert.match(text, /forecast per call: \$.*incurred estimate: charged/);
      assert.doesNotMatch(text + JSON.stringify(finished), /PRIVATE|offline-fixture|answer\.json|gpt-6\.3-astra/);
    }
  }
  await observe(quickPlan);
  await observe(codexPlan);
  writeFileSync(catalog, '{"models":[]}');
  const resumed = result(['status', 'codex-preview', '--json']);
  const { phases, byModel, estimatedMicros } = resumed.agents.codexEstimate;
  const { maxRepairs, completions } = codexPlan.preview.automation;
  assert.deepEqual(phases.map(({ calls, state, estimatedMicros, ...row }) => row),
    codexPlan.preview.phasePlan.rows.map(row => row.phase === 'fix'
      ? { ...row, occurrences: maxRepairs + completions }
      : row.phase === 're-review' ? { ...row, occurrences: maxRepairs }
        : ['correction', 'spec-re-review'].includes(row.phase) ? { ...row, occurrences: PLANNING_REPAIRS } : row));
  assert.equal(estimatedMicros, 82);
  assert.equal(byModel['gpt-6.1-terra'].estimatedMicros, 28);
  assert.equal(byModel['gpt-6.2-sol'].estimatedMicros, 54);
  assert.equal(resumed.taskBudget.usd.codexEstimatedUsd, 82 / 1e6);
  const actual = readFileSync(join(dir, 'codex-calls'), 'utf8').trim().split('\n').map(JSON.parse);
  const used = [quickPlan.preview.phasePlan.rows[0], ...phases.filter(row => row.state === 'charged')];
  assert.deepEqual(actual, used.map(row => [row.role, row.model, 'model_reasoning_effort=' + JSON.stringify(row.effort)]));
  const journal = JSON.parse(readFileSync(join(cwd, '.agents/factory/events/codex-preview.json')));
  assert.deepEqual(Object.keys(journal).sort(), ['calls', 'check', 'final', 'limits', 'runId', 'version']);
  for (const call of journal.calls) {
    assert.deepEqual(Object.keys(call).sort(), ['action', 'endedAt', 'executor', 'lastEventAt', 'phase', 'role', 'seq', 'startedAt', 'tokens']);
  }
  assert.doesNotMatch(JSON.stringify(journal), /PRIVATE|gpt-|effort/);
  for (const [name, store] of [['codex-quick', 'workflows'], ['codex-preview', 'agents']]) {
    const path = '.agents/factory/' + store + '/' + name + '.json';
    const original = readFileSync(join(cwd, path), 'utf8');
    const damaged = JSON.parse(original);
    if (damaged.quickCall) {
      damaged.prompt.phasePlan.rows[0].reason = 'PRIVATE forged reason';
      damaged.quickCall.codexEstimate = { model: 'claude-other' };
    } else {
      damaged.phasePlan.rows[0].model = 'gpt-6.3-astra';
    }
    put(path, JSON.stringify(damaged));
    const status = factory(['status', name, '--live', '--json']);
    assert.equal(JSON.parse(status).live.codexEstimate, undefined);
    assert.doesNotMatch(status + factory(['watch', name, '--live']), /PRIVATE|claude-other|gpt-/);
    put(path, original);
  }
  // Run two complete learning cycles through the installed CLI. The local adapter
  // asks for one repair, and the real verifier fails at the same test declaration.
  delete env.NODE_TEST_CONTEXT;
  const learning = {
    topic: 'greeting', role: 'Implementer', path: 'hello.js', rule: 'Check the greeting language.',
    example: 'A translation was missing.', reason: 'Some greetings were untranslated.', benefit: 'Consistent greetings.',
  };
  put('../learning.mjs', `${statusReply.adapter}
    import fs from 'node:fs';
    const { role, remaining } = JSON.parse(fs.readFileSync(0));
    fs.appendFileSync('../learning-calls', role + '\\n');
    const repair = role === 'Reviewer' && remaining.repairs;
    const summary = repair ? 'LEARNING_V1 ' + JSON.stringify(${JSON.stringify(learning)}) : 'PRIVATE';
    console.log(JSON.stringify({ agent: 'PRIVATE-' + role, summary, tokens: 3, costMicros: 5,
      verdict: role === 'Reviewer' ? (repair ? 'REQUEST CHANGES' : 'APPROVE') : undefined }));
  `);
  put('.agents/orchestrator.yaml', 'verifier:\n  test_command: node --test --test-reporter=tap red.cjs\n');
  put('red.cjs', "require('node:test')('PRIVATE case', () => require('node:assert/strict').equal(0, 1))");
  const announcements = [];
  for (const name of ['learn-a', 'learn-b']) {
    const second = name === 'learn-b';
    ticket({ highRisk: second });
    cpSync(join(cwd, change), join(cwd, 'openspec/changes', name), { recursive: true });
    const runRoles = ['run', name, '--adapter', '../learning.mjs', '--limits', '../limits.json'];
    assert.equal(result(['intake', name, 'request.json']).tier, second ? 'Strict' : 'Standard');
    assert.equal(result(runRoles).phase, 'review');
    const reviewed = result(runRoles);
    assert.equal(reviewed.phase, 'verify');
    assert.deepEqual(reviewed.usage, { tokens: 15, costMicros: 25 });
    const input = JSON.stringify({ ...learning, topic: 'spacing', rule: 'Leave a space before the name.',
      example: second ? 'A surname touched the greeting.' : 'A first name touched the greeting.' });
    const correct = spawnSync(process.execPath, [entry, 'learning', 'record-correction', name, '--json'], {
      cwd, env, encoding: 'utf8', input, timeout: 10000,
    });
    assert.equal(correct.status, 0, correct.stderr);
    const failed = result(['verify', name, ...(second ? ['--reviewed'] : [])], 1);
    assert.equal(failed.phase, 'failed');
    for (const outcome of [reviewed, JSON.parse(correct.stdout), failed]) {
      assert.equal(Boolean(outcome.learningSuggestion), second, JSON.stringify(outcome));
      if (second) announcements.push(outcome.learningSuggestion);
    }
    assert.equal(result(['resume', name]).learningSuggestion, undefined);
  }
  assert.deepEqual(announcements.map(x => x.draft.references.map(r => r.kind)),
    [['review', 'review'], ['correction', 'correction'], ['check', 'check']]);
  assert.equal(readFileSync(join(dir, 'learning-calls'), 'utf8').trim().split('\n').length, 10);
  const scan = JSON.parse(cli(['learning', 'scan', '--json']));
  assert.deepEqual(scan.drafts.map(x => x.draft.digest).sort(), announcements.map(x => x.draft.digest).sort());
  const exported = cli(['learning', 'export', '--json']);
  assert.equal(JSON.parse(exported).observations.length, 6);
  assert.doesNotMatch(exported, /PRIVATE|assert\.equal|LEARNING_V1|announced|usd|ledger/);
  assert.equal(existsSync(join(cwd, 'openspec/knowledge.json')), false);
  assert.equal(existsSync(join(cwd, 'openspec/learning.json')), false);
  assert.ok(!existsSync(join(cwd, 'decoy')));
  assert.deepEqual(snapshot(), before);
});

test('Factory localizes stored-language Markdown only and leaves evidence bytes unchanged', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-report-language-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (command, args) => {
    const result = spawnSync(command, args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  run('git', ['init', '-q']);
  mkdirSync(join(cwd, 'openspec/changes/demo'), { recursive: true });
  mkdirSync(join(cwd, '.agents/factory/workflows'), { recursive: true });
  const file = join(cwd, '.agents/factory/workflows/demo.json');
  const report = (factory, ...options) => run(process.execPath, [
    join(root, 'bin/agent-orchestrator.js'),
    ...(factory ? ['factory', 'report', 'demo'] : ['hooks', 'report', '--change', 'demo']), ...options,
  ]);
  writeFileSync(file, JSON.stringify({ triage: { language: 'uk' } }));
  assert.match(report(true), /## Поточні перевірки\n\nПеревірки: успішно 0, невдало 0, недоступно 0/);
  assert.match(report(false), /## Current checks/);
  assert.equal(report(true, '--json'), report(false, '--json'));
  writeFileSync(file, JSON.stringify({ identity: 'description:додай кнопку' }));
  assert.match(report(true), /Checks: 0 passed/);
});
