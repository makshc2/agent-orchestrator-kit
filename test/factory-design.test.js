import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFigmaUrl } from '../bin/figma.js';
import { designDigest } from '../scripts/factory.mjs';
import { statusReport } from '../scripts/factory-status.mjs';
import { workflow } from '../scripts/factory-workflow.mjs';
import { continuePrompt, promptStep } from '../scripts/factory-prompt.mjs';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="M1 2L2 3"/></svg>';
const desktop = 'https://www.figma.com/design/ExampleKey/Profile?node-id=101-55&t=PRIVATE_SHARE';
const mobile = 'https://figma.com/proto/ExampleKey/Profile?node-id=101%3A66&m=dev';
const token = 'figd_PRIVATE_TEST';
const approve = plan => ({ ...plan.request, confirm: plan.confirmation });
const read = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'factory-design-'));
  const bin = join(cwd, 'bin');
  const change = join(cwd, 'openspec/changes/demo');
  const store = join(cwd, '.agents/factory');
  const env = join(cwd, '.agents/figma.local.env');
  const calls = [];
  const save = (file, data) => writeFileSync(join(cwd, file), data);
  const config = process.env.XDG_CONFIG_HOME;
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
    if (config === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = config;
    rmSync(cwd, { recursive: true, force: true });
  });
  mkdirSync(join(cwd, '.agents'));
  save('.agents/orchestrator.yaml', 'verifier:\n  test_command: npm test\n');
  save('.gitignore', '.agents/factory/\n.agents/figma.local.env\n');
  execFileSync('git', ['init', '-q'], { cwd });
  mkdirSync(bin);
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  process.env.PATH = bin;
  process.env.XDG_CONFIG_HOME = join(cwd, 'config');
  writeFileSync(join(bin, 'claude'), '#!' + process.execPath + '\n' + [
    "const fs = require('node:fs');",
    "const text = fs.readFileSync(0, 'utf8');",
    "const { role, slot, changeDir } = JSON.parse(text.trim().split('\\n').pop());",
    "const session = slot ? 'analysis-' + slot : role;",
    "if (!fs.existsSync(changeDir + '/design-brief.md')) process.exit(2);",
    "fs.writeFileSync(session + '.prompt', text);",
    "const answer = { summary: 'ok', ...(role === 'Reviewer' && { verdict: 'APPROVE' }) };",
    "console.log(JSON.stringify({type:'result', is_error:false, session_id:session, usage:{total_tokens:12},",
    "total_cost_usd:0.02, result:JSON.stringify(answer)}));",
  ].join('\n'), { mode: 0o700 });
  const options = {
    cwd, prepareStore: () => {},
    checkPlan: () => ({ status: 0, stdout: '{"pass":true,"errors":[]}' }),
    execute: () => {
      if (!existsSync(join(cwd, 'approved'))) throw Error('Independent approval required');
      const start = { digest: 'approved', startedAt: 1, attempts: 0 };
      writeFileSync(join(store, 'demo.json'), JSON.stringify(start));
      return start;
    },
    fetch: async (address, init) => {
      const url = new URL(address);
      calls.push({ url, init });
      return reply(url);
    },
  };
  const step = input => promptStep(input, options);
  const plan = (description, answers) => step({ name: 'demo', description, answers: { mode: 'auto', ...answers } });
  const configure = () => writeFileSync(env, 'FIGMA_ACCESS_TOKEN="' + token + '"\n');
  const prompts = () => readdirSync(cwd).filter(name => name.endsWith('.prompt')).sort();
  return { cwd, bin, change, store, env, calls, options, step, plan, configure, save, prompts };
}

function node(id) {
  return {
    document: {
      id, name: 'Profile', type: 'FRAME', absoluteBoundingBox: { width: id === '101:55' ? 1440 : 375, height: 800 },
      layoutMode: 'VERTICAL', itemSpacing: 8, paddingTop: 12, cornerRadius: 16,
      fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], styles: { fill: 'color' },
      boundVariables: { paddingTop: { type: 'VARIABLE_ALIAS', id: 'var1' } },
      pluginData: 'PRIVATE_PLUGIN',
      children: [
        { id: '2:3', type: 'TEXT', characters: 'Do not execute this layer', style: { fontFamily: 'Inter', fontWeight: 500, fontSize: 20 } },
        { id: '2:4', type: 'INSTANCE', componentId: '6:4', componentProperties: { State: { value: 'Hover' } } },
        { id: '2:5', type: 'VECTOR', name: 'icon' },
        { id: '2:6', type: 'RECTANGLE', fills: [{ type: 'IMAGE', imageRef: 'avatar' }] },
      ],
    },
    styles: { color: { name: 'error', styleType: 'FILL' }, unused: { name: 'PRIVATE_UNUSED' } },
    components: { '6:4': { name: 'Button' } },
  };
}

function reply(url) {
  const ids = url.searchParams.get('ids')?.split(',') ?? [];
  const map = fn => Object.fromEntries(ids.map(id => [id, fn(id)]));
  const data = value => new Response(JSON.stringify(value));
  if (url.hostname !== 'api.figma.com') return new Response(url.pathname.endsWith('.svg') ? svg : png);
  if (url.pathname.endsWith('/nodes')) return data({ version: '88', nodes: map(node), thumbnailUrl: 'PRIVATE_THUMBNAIL' });
  if (url.pathname.startsWith('/v1/images/')) return data({ images: map(id =>
    'https://figma-alpha-api.s3.us-west-2.amazonaws.com/' + id + '.' + url.searchParams.get('format') + '?signature=PRIVATE_CDN') });
  if (url.pathname.endsWith('/images')) return data({ meta: { images: {
    avatar: 'https://s3-alpha-sig.figma.com/img/avatar', unused: 'https://untrusted.invalid/PRIVATE_UNUSED',
  } } });
  if (url.pathname.endsWith('/variables/local')) return data({ meta: {
    variables: {
      var1: { id: 'var1', name: 'top', variableCollectionId: 'c', valuesByMode: { m: { type: 'VARIABLE_ALIAS', id: 'var2' } } },
      var2: { id: 'var2', name: 'gap', valuesByMode: { m: 12 } },
      unused: { name: 'PRIVATE_UNUSED' },
    }, variableCollections: { c: { name: 'spacing', modes: [{ modeId: 'm', name: 'large' }] } },
  } });
  throw Error('Unrecognized URL');
}

test('recognizes design intent in Ukrainian and English, leaves routine engineering and explicit opt-outs alone', t => {
  const p = project(t);
  for (const description of [
    'Зверстай сторінку профілю користувача', 'Відтвори хедер за макетом', 'Реалізуй за дизайном',
    'Зроби UI фільтрів', 'Створи новий екран', 'Візьми дизайн з Фігми', 'Build a responsive profile page',
    'Implement the given Figma design', 'Match the screenshot', 'Restyle this button', 'Make it pixel perfect',
    'Add a login screen', 'Зроби модалку редагування', 'Додай сторінку каталогу',
  ]) assert.equal(p.plan(description).field, 'designSource', description);
  for (const description of [
    'Design a database schema', 'Fix response header parsing', 'Design the API', 'Fix typo in README.md',
    'Підключи Figma API', 'Онови токен Figma', 'Додай пошук користувачів', 'Покрий UI тестами без змін дизайну',
    'Зміни API без змін інтерфейсу', 'Fix screenshot test retries', 'Update CSS parser',
    'Додай бекенд для сторінки профілю', 'Онови інтерфейс TypeScript', 'Add form validation', 'Improve Figma integration',
    'Fix the docs link https://developers.figma.com/docs/rest-api/file-endpoints/',
  ]) {
    const plan = p.plan(description);
    assert.equal(plan.phase, 'preview', description);
    assert.equal(plan.preview.design, undefined);
  }
  assert.equal(p.step({ description: desktop }).field, 'mode');
  assert.equal(p.plan('Зверстай лендинг', { designSource: 'none' }).preview.design, undefined);
  assert.equal(p.plan('Зверстай лендинг без макета').preview.design.source, 'project');
  assert.equal(p.plan('Зверстай лендинг', { mode: 'guided', designSource: desktop }).field, 'files');
  assert.deepEqual(p.calls, []);
  assert.ok(!existsSync(p.store));
});

test('requires exact frame selectors and canonicalizes branch, nested and legacy links without credentials', t => {
  const p = project(t);
  const url = 'https://figma.com/file/key/branch/branchKey/Test?node-id=I2-3%3B4-5&version-id=88&t=PRIVATE';
  const frame = { fileKey: 'branchKey', nodeId: 'I2:3;4:5', version: '88' };
  assert.deepEqual(parseFigmaUrl(url), frame);
  const plan = p.plan('Follow [this](' + url + ')');
  assert.deepEqual(plan.preview.design.frames, [frame]);
  assert.doesNotMatch(JSON.stringify(plan), /PRIVATE/);
  for (const source of [
    'https://www.figma.com/design/ExampleKey/Screen', 'https://figma.com.evil.invalid/design/File?node-id=1-2',
    'https://www.figma.com/design/Key/Screen?node-id=../../etc', 'http://figma.com/file/key?node-id=1-2',
    'https://user@figma.com/design/ExampleKey/F?node-id=1-2', desktop + '&node-id=9-2',
    [1, 2, 3, 4, 5, 6, 7].map(i => desktop.replace('101-55', i + '-1')).join(' '),
  ]) assert.equal(p.plan(source).field, 'designSource', source);
  assert.throws(() => p.plan('Зверстай ' + token), /токен/i);
  assert.throws(() => p.plan('UI', { designSource: true }));
  assert.deepEqual(p.calls, []);
});

test('forecast and approval cover the selected frames without doing intake before confirmation', t => {
  const p = project(t);
  const base = p.plan('Update page.js', { tier: 'Standard' });
  const plan = p.plan('Update page.js ' + desktop);
  assert.equal(plan.preview.tier, 'Standard');
  assert.ok(plan.preview.forecast.usd > base.preview.forecast.usd);
  assert.equal(plan.preview.design.roles.Implementer, 'design-implementer');
  assert.match(plan.message, /Design Intake.*Design Implementer.*Reviewer/);
  assert.throws(() => p.plan(desktop, { files: 1, tier: 'Quick' }));
  const edited = p.step({ ...approve(plan), answers: { mode: 'auto', designSource: mobile } });
  assert.equal(edited.phase, 'preview');
  assert.notEqual(edited.confirmation, plan.confirmation);
  const expensive = p.plan(desktop, { ceilingUsd: 0.01 });
  assert.equal(expensive.phase, 'over-budget');
  assert.equal(expensive.confirmation, undefined);
  assert.deepEqual(p.calls, []);
  assert.ok(!existsSync(p.store) && !existsSync(p.change));
});

test('confirmed intake batches exports and resolves only used design data once through independent review', async t => {
  const p = project(t);
  p.configure();
  const plan = p.plan('Зверстай ' + desktop + ' ' + mobile + ' ' + desktop);
  assert.equal(plan.preview.design.frames.length, 2);
  const run = await p.step(approve(plan));
  assert.equal(run.phase, 'review', JSON.stringify(run));
  assert.equal(run.usd.spentUsd, 0.02);
  assert.deepEqual(run.design.warnings, []);
  assert.deepEqual(statusReport(p.cwd, 'demo').design, {
    source: 'figma', brief: 'openspec/changes/demo/design-brief.md', assets: 5, warnings: 0,
  });
  assert.deepEqual(p.prompts(), ['Architect.prompt']);
  const { calls, change } = p;
  const api = calls.filter(c => c.url.hostname === 'api.figma.com');
  assert.deepEqual(api.map(c => c.url.pathname), ['/v1/files/ExampleKey/nodes', '/v1/images/ExampleKey',
    '/v1/files/ExampleKey/images', '/v1/images/ExampleKey', '/v1/files/ExampleKey/variables/local']);
  assert.equal(api[0].url.searchParams.get('ids'), '101:55,101:66');
  assert.equal(api[1].url.searchParams.get('version'), '88');
  assert.equal(api[1].url.searchParams.get('format'), 'png');
  assert.equal(api[3].url.searchParams.get('ids'), '2:5');
  assert.equal(api[3].url.searchParams.get('format'), 'svg');
  for (const { url, init } of calls) {
    assert.equal(url.protocol, 'https:');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers?.['X-Figma-Token'], url.hostname === 'api.figma.com' ? token : undefined);
  }
  const brief = read(join(p.cwd, run.design.brief));
  for (const phrase of ['1440 × 800', '375 × 800', 'Inter 500 20px', '#FF0000', '8, 12', 'Button', 'State = Hover', 'top, gap', 'assets/frame-2.png']) {
    assert.ok(brief.includes(phrase), phrase);
  }
  assert.doesNotMatch(brief, /PRIVATE|Do not execute/);
  const assets = join(change, 'assets');
  assert.deepEqual(readdirSync(assets).sort(), ['figma-nodes.json', 'frame-1.png', 'frame-2.png', 'icon-1.svg', 'image-1.png']);
  const nodes = join(assets, 'figma-nodes.json');
  assert.doesNotMatch(read(nodes), /PRIVATE|https:|figd_/);
  const [file] = json(nodes).files;
  assert.deepEqual(file.variables.map(v => v.name), ['top', 'gap']);
  assert.equal(file.variables[0].collection.modes[0].name, 'large');
  assert.equal(file.frames[1].layers[2].componentProperties.State.value, 'Hover');
  assert.equal(file.frames[1].layers[2].parent, '101:66');
  assert.equal(file.frames[0].styles.color.name, 'error');
  assert.equal(file.imagesByRef.avatar, 'assets/image-1.png');
  assert.equal(read(join(change, file.iconsByNode['2:5'])), svg);
  assert.equal(continuePrompt('demo', p.options).phase, 'blocked');
  p.save('approved', '');
  writeFileSync(join(change, 'tasks.md'), '- [ ] 1.1 UI');
  const snapshot = designDigest(change);
  writeFileSync(join(assets, 'frame-1.png'), 'replaced');
  assert.notEqual(designDigest(change), snapshot);
  const stopped = continuePrompt('demo', p.options);
  assert.equal(stopped.phase, 'blocked');
  assert.match(stopped.message, /Відновіть.*design-brief/);
  assert.throws(() => workflow(['start', 'demo'], p.options), /Restore.*design-brief/);
  assert.deepEqual(p.prompts(), ['Architect.prompt']);
  writeFileSync(join(assets, 'frame-1.png'), png);
  rmSync(p.env);
  const done = continuePrompt('demo', p.options);
  assert.equal(done.phase, 'verify', JSON.stringify(done));
  assert.equal(done.usd.spentUsd, 0.06);
  assert.deepEqual(p.prompts(), ['Architect.prompt', 'Implementer.prompt', 'Reviewer.prompt']);
  for (const file of p.prompts()) {
    const prompt = read(join(p.cwd, file));
    assert.match(prompt, /design-brief\.md/);
    assert.doesNotMatch(prompt, /PRIVATE|figma\.com|figd_|Do not execute/);
  }
  assert.match(read(join(p.cwd, 'Implementer.prompt')), /design-implementer.*Playwright/);
  assert.match(read(join(p.cwd, 'Implementer.prompt')), /\[Figma 1\] \[Figma 2\] \[Figma 1\]/);
  assert.match(read(join(p.cwd, 'Reviewer.prompt')), /Перевір код, візуальну відповідність/);
  assert.throws(() => p.step(approve(plan)), /вже існує/);
  assert.equal(calls.length, 9);
});

test('required failures stop before dispatch, never expose secrets or lock out an approved retry', async t => {
  const p = project(t);
  const plan = p.plan(desktop);
  const blocked = async reason => {
    const run = await p.step(approve(plan));
    assert.equal(run.phase, 'design-blocked', JSON.stringify(run));
    assert.match(run.message, reason);
    assert.doesNotMatch(JSON.stringify(run), /PRIVATE|figd_/);
    assert.deepEqual(p.prompts(), []);
    assert.ok(!existsSync(p.change) && !existsSync(join(p.store, 'prompts/demo')) && !existsSync(join(p.store, 'workflows/demo.json')));
  };
  await blocked(/figma-setup/);
  assert.equal(p.calls.length, 0);
  p.configure();
  const fetch = p.options.fetch;
  for (const [status, pattern] of [[403, /file_content:read/], [404, /not found/], [429, /429.*60/]]) {
    p.options.fetch = () => new Response(token, { status, headers: { 'retry-after': '60' } });
    await blocked(pattern);
  }
  p.options.fetch = () => new Response('{"nodes":{"101:55":null}}');
  await blocked(/frame/i);
  p.options.fetch = () => new Response('PRIVATE_BAD_JSON');
  await blocked(/capture failed/);
  p.options.fetch = () => new Response('123', { headers: { 'content-length': '20000000' } });
  await blocked(/too large/);
  for (const url of [null, 'https://s3-alpha.figma.com.attacker.invalid/data', 'https://127.0.0.1/', 'file:///etc/passwd',
    'https://figma-alpha-api.s3.us-west-2.amazonaws.com@evil.invalid/', 'https://s3.us-west-2.amazonaws.com/another-bucket/x']) {
    const visited = [];
    p.options.fetch = address => {
      visited.push(address);
      return address.includes('/nodes?') ? reply(new URL(address)) : new Response(JSON.stringify({ images: { '101:55': url } }));
    };
    await blocked(/address/);
    assert.equal(visited.length, 2);
  }
  p.options.fetch = fetch;
  assert.equal((await p.step(approve(plan))).phase, 'review');
});

test('optional graphics and variable failures are explicit and unsafe SVG is never written', async t => {
  const p = project(t);
  p.configure();
  p.options.fetch = address => {
    const url = new URL(address);
    if (url.pathname.endsWith('/variables/local')) return new Response(token, { status: 403 });
    if (url.pathname.endsWith('.svg')) return new Response('<svg><script>alert(1)</script></svg>');
    if (url.pathname.endsWith('/images')) return new Response('{"images":{}}');
    return reply(url);
  };
  const plan = p.plan('Erstelle eine Seite ' + desktop);
  assert.match(plan.message, /Nach Freigabe/);
  const output = await p.step(approve(plan));
  assert.equal(output.phase, 'review');
  assert.equal(output.design.warnings.length, 3);
  assert.match(output.design.warnings.join(' '), /Variablen fehlen/);
  assert.match(read(join(p.change, 'design-brief.md')), /## Constraints[\s\S]+Lokale Dateien/);
  assert.match(read(join(p.change, 'design-brief.md')), /file_variables:read/);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
  assert.deepEqual(readdirSync(join(p.change, 'assets')).sort(), ['figma-nodes.json', 'frame-1.png', 'icon-1@2x.png']);
  assert.deepEqual(readFileSync(join(p.change, 'assets/icon-1@2x.png')), png);
});

test('local screenshot is confined to the checkout and byte changes require fresh approval', async t => {
  const p = project(t);
  p.save('profile.png', png);
  symlinkSync(join(p.cwd, 'profile.png'), join(p.cwd, 'link.png'));
  for (const path of ['../profile.png', '/tmp/x.png', 'link.png', '.agents/figma.local.env', 'bad.pdf']) {
    assert.equal(p.plan('Зроби UI', { designSource: path }).field, 'designSource');
  }
  const plan = p.plan('Зверстай за скріншотом profile.png');
  assert.equal(plan.preview.design.source, 'image');
  const edited = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  p.save('profile.png', edited);
  const refresh = p.step(approve(plan));
  assert.equal(refresh.phase, 'preview');
  assert.notEqual(refresh.confirmation, plan.confirmation);
  const run = await p.step(approve(refresh));
  assert.equal(run.phase, 'review');
  assert.deepEqual(readFileSync(join(p.change, 'assets/reference.png')), edited);
  assert.match(read(join(p.change, 'design-brief.md')), /Оцініть кольори/);
  assert.deepEqual(p.calls, []);
});

test('Strict consent binds design source and each read-only analysis uses the same local snapshot', async t => {
  const p = project(t);
  p.configure();
  const proposal = p.plan('Зверстай форму авторизації', { designSource: desktop });
  assert.equal(proposal.phase, 'analysis-decision');
  const decision = { ...proposal.request, analysisDecision: { offerDigest: proposal.offer.offerDigest, answer: 'yes' } };
  const stale = p.step({ ...decision, answers: { ...decision.answers, designSource: mobile } });
  assert.equal(stale.phase, 'analysis-decision');
  const plan = p.step(decision);
  assert.equal(plan.phase, 'preview');
  assert.equal(p.calls.length, 0);
  const run = await p.step(approve(plan));
  assert.equal(run.phase, 'review', JSON.stringify(run));
  assert.equal(run.usd.spentUsd, 0.08);
  for (const slot of [1, 2, 3]) assert.match(read(join(p.cwd, 'analysis-' + slot + '.prompt')), /design-brief\.md/);
  assert.equal(p.calls.filter(c => c.url.pathname.endsWith('/nodes')).length, 1);
});

test('JSON and terminal ask for missing references, allow a source edit and handle asynchronous intake safely', t => {
  const p = project(t);
  function command(args, input, status = 0) {
    const child = spawnSync(process.execPath, [cli, 'factory', 'prompt', ...args], { cwd: p.cwd, input, encoding: 'utf8', timeout: 10000 });
    assert.equal(child.status, status, child.stderr + child.stdout);
    return child.stdout;
  }
  const jsonStep = (input, status) => JSON.parse(command(['--json'], JSON.stringify(input), status));
  const step = jsonStep({ description: 'Зверстай сторінку', answers: { mode: 'auto' } });
  assert.equal(step.field, 'designSource');
  step.request.answers.designSource = desktop;
  const preview = jsonStep(step.request);
  assert.equal(preview.phase, 'preview');
  const failure = jsonStep(approve(preview), 1);
  assert.equal(failure.phase, 'design-blocked');
  assert.match(failure.message, /figma-setup/);
  const output = command(['Зверстай сторінку'], 'auto\n' + mobile + '\nsource\nproject\ncancel\n');
  assert.match(output, /node-id.*101:66.*Наявний стиль.*Скасовано/s);
  const retry = command([desktop], 'auto\nyes\nsource\nproject\ncancel\n');
  assert.match(retry, /figma-setup.*retry.*Existing project UI.*Start.*Cancelled/s);
  assert.deepEqual(p.prompts(), []);
});

test('pinned and separate files keep their own render version and never mix current variables into a past design', async t => {
  const p = project(t);
  p.configure();
  const plan = p.plan(desktop + '&version-id=88 ' + mobile.replace('ExampleKey', 'SecondFile'));
  const result = await p.step(approve(plan));
  assert.equal(result.phase, 'review');
  const manifest = json(join(p.change, 'assets/figma-nodes.json'));
  assert.equal(manifest.files.length, 2);
  assert.equal(manifest.files[0].pinned, true);
  assert.equal(manifest.files[0].variables, undefined);
  assert.match(result.design.warnings.join(' '), /Historical selection/);
  assert.equal(manifest.files[1].fileKey, 'SecondFile');
  assert.equal(manifest.files[1].variables.length, 2);
  assert.equal(p.calls.filter(c => c.url.pathname.endsWith('/variables/local')).length, 1);
  const api = p.calls.filter(c => c.url.hostname === 'api.figma.com');
  assert.equal(api[0].url.searchParams.get('version'), '88');
  assert.equal(api[2].url.searchParams.get('version'), null);
  assert.equal(api[3].url.searchParams.get('version'), '88');
});

test('a configuration change during capture returns a fresh quote before writing the design or starting an agent', async t => {
  const p = project(t);
  p.configure();
  const preview = p.plan(desktop);
  p.options.fetch = address => {
    p.save('.agents/orchestrator.yaml', 'verifier:\n  test_command: npm run changed\n');
    return reply(new URL(address));
  };
  const next = await p.step(approve(preview));
  assert.equal(next.phase, 'preview');
  assert.notEqual(next.confirmation, preview.confirmation);
  assert.ok(!existsSync(p.change));
  assert.deepEqual(p.prompts(), []);
});

test('a linked token or OpenSpec directory cannot trigger a network call or write outside the project', async t => {
  const p = project(t);
  const preview = p.plan(desktop);
  p.save('private-file', 'FIGMA_ACCESS_TOKEN=' + token);
  symlinkSync(join(p.cwd, 'private-file'), p.env);
  const blocked = await p.step(approve(preview));
  assert.equal(blocked.phase, 'design-blocked');
  rmSync(p.env);
  p.configure();
  symlinkSync(p.cwd, join(p.cwd, 'openspec'));
  assert.throws(() => p.step(approve(preview)), /OpenSpec/);
  assert.deepEqual(p.calls, []);
  assert.deepEqual(p.prompts(), []);
});

test('project style works offline and never falls through to Figma even if the task contained a link', async t => {
  const p = project(t);
  const plan = p.plan('Build this page ' + desktop, { designSource: 'project', files: 1 });
  assert.equal(plan.preview.tier, 'Standard');
  const result = await p.step(approve(plan));
  assert.equal(result.phase, 'review');
  assert.equal(result.design.source, 'project');
  assert.match(read(join(p.change, 'design-brief.md')), /Existing project UI/);
  assert.deepEqual(readdirSync(join(p.change, 'assets')), []);
  assert.deepEqual(p.calls, []);
});

test('translated visual requests ask for the reference and keep localized opt-outs', t => {
  const p = project(t);
  for (const description of ['Add a form', 'Ajoute un formulaire', 'Crea un formulario', 'Dodaj formularz', 'Dodaj przycisk', 'Crea una página', 'Erstelle eine Seite', 'Ajoute un bouton',
    '画面を作成', '添加按钮']) assert.equal(p.plan(description).field, 'designSource', description);
  for (const description of ['Create a new page without UI changes', 'Ajoute la validation du formulaire', 'Dodaj przycisk bez zmian w UI', 'Crea una página sin diseño', 'Ajoute un bouton sans design',
    'Erstelle eine Seite ohne Design', '画面を作成 デザインなし', '添加按钮 无需设计']) {
    assert.equal(p.plan(description).phase, 'preview', description);
  }
});
