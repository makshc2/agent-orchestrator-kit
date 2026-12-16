import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
  groupKey, makeObservation, normalizeFinding, normalizeRule, readLearningCache, updateLearningCache, validObservations,
} from '../bin/learning-store.js';
import { CANONICAL_ROLE_TOKENS, LIMIT } from '../bin/project-knowledge.js';

const finding = {
  topic: 'hook-writes', role: 'Implementer', path: 'bin/hooks', rule: 'Keep reports read-only.',
  example: 'A report created a file.', reason: 'Reports run during inspection.', benefit: 'Inspection leaves the worktree unchanged.',
};
const check = { check: 'c'.repeat(64), fingerprint: 'a'.repeat(64) };
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const observation = index => makeObservation('change-' + index, 'review', finding);
const empty = () => ({ version: 1, observations: [], announced: [] });
const bytes = value => Buffer.byteLength(JSON.stringify(value) + '\n');
const denied = work => assert.throws(work, { name: 'Error', message: 'learning cache is unavailable or invalid' });
const store = '.agents/factory/learning';
const moduleUrl = new URL('../bin/learning-store.js', import.meta.url).href;

function project(t, ignore = '.agents/factory/\n') {
  const root = mkdtempSync(join(tmpdir(), 'learning-store-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-q');
  const ignoreFile = join(root, '.gitignore');
  writeFileSync(ignoreFile, ignore);
  const dir = join(root, store);
  const read = () => readLearningCache(root);
  const update = mutate => updateLearningCache(root, mutate);
  const append = index => update(cache => cache.observations.push(observation(index)));
  return { root, dir, file: join(dir, 'cache.json'), lock: join(dir, '.lock'), git, ignoreFile, read, update, append };
}

test('findings have seven safe fields and normalize only the role alias and outer text whitespace', () => {
  for (const role of CANONICAL_ROLE_TOKENS) assert.deepEqual(normalizeFinding({ ...finding, role }), { ...finding, role });
  assert.deepEqual(normalizeFinding({ ...finding, role: 'Reviewer', example: '  one  two  ' }),
    { ...finding, role: 'Spec Reviewer', example: 'one  two' });
  const boundary = { ...finding, topic: '9'.repeat(64), path: 'p'.repeat(180), rule: '🙂'.repeat(240) };
  assert.deepEqual(normalizeFinding(boundary), boundary);
  for (const field of Object.keys(finding)) {
    const { [field]: omitted, ...missing } = finding;
    assert.equal(normalizeFinding(missing), null);
    for (const value of [null, 12, {}, ['a'], '', ' ', 'A\nB', 'a\u200eb', '\ufeffabc', 'a\ud800b', 'a\udfffb']) {
      assert.equal(normalizeFinding({ ...finding, [field]: value }), null);
    }
  }
  for (const field of ['rule', 'reason', 'benefit', 'example']) {
    for (const value of ['🙂'.repeat(241), 'See https://private.example', 'a@b', '/etc/private', 'secret=value',
      'Bearer SENTINEL', 'Use ~/private', 'C:\\private', 'a\u2028b', 'a\u2029b']) {
      assert.equal(normalizeFinding({ ...finding, [field]: value }), null);
    }
  }
  for (const patch of [
    { topic: 'a'.repeat(65) }, { topic: 'bad--slug' }, { topic: 'sk-private' }, { role: 'reviewer' }, { role: 'Unknown' },
    { path: 'p'.repeat(181) }, { path: '.' }, { path: 'src/../other' }, { path: 'src//src' }, { path: './src' },
    { source: 'forged' }, { ref: hash('forged') }, { kind: 'check' }, { approved: true }, check,
  ]) assert.equal(normalizeFinding({ ...finding, ...patch }), null);
});

test('automatic refs use the canonical role, normalized rule and full safe change name across channels', () => {
  const first = 'a'.repeat(99) + 'b';
  const second = 'a'.repeat(99) + 'c';
  const body = { ...finding, role: 'Spec Reviewer' };
  const key = hash({ topic: body.topic, role: body.role, path: body.path, rule: 'keep reports read-only.' });
  assert.equal(normalizeRule('  KEEP\tReports   READ-only.  '), 'keep reports read-only.');
  assert.equal(groupKey(body), key);
  const review = makeObservation(first, 'review', { ...finding, role: 'Reviewer' });
  assert.deepEqual(review, { source: first, ref: hash([first, key]), kind: 'review', ...body });
  const correction = makeObservation(first, 'correction', { ...body, rule: '  KEEP  reports read-only. ', example: 'New.' });
  assert.equal(correction.ref, review.ref);
  const other = makeObservation(second, 'check', body, check);
  assert.deepEqual(other, { source: second, ref: hash([second, key]), kind: 'check', ...body, ...check });
  assert.notEqual(review.ref, other.ref);
  assert.equal(validObservations([review, other]), true);
  assert.equal(validObservations([review, correction]), false);
  for (const source of [first + 'x', 'archive', '1change', 'sk-private', '-change', 'bad--name', 'AA', '../change', null]) {
    assert.equal(makeObservation(source, 'review', finding), null);
  }
  for (const kind of ['check', 'other', 'review', 'correction']) {
    assert.equal(makeObservation(first, kind, finding, { check: check.check }), null);
  }
  assert.equal(makeObservation(first, 'review', finding, check), null);
  assert.equal(makeObservation(first, 'other', finding), null);
  assert.equal(makeObservation(first, 'check', finding, { ...check, forged: true }), null);
});

test('transfers require canonical observations and unique derived refs within the count limit', () => {
  const item = observation(1);
  const checked = makeObservation('change-1', 'check', finding, check);
  for (const value of [null, [], {}, { ...item, check: check.check }, { ...item, fingerprint: check.fingerprint },
    { ...item, source: 'other' }, { ...item, ref: hash('forged') }, { ...item, role: 'Reviewer' }, { ...item, kind: 'check' },
    { ...item, path: 'other' }, { ...item, rule: 'New.' }, { ...item, example: '  new' }, { ...checked, check: 'B'.repeat(64) },
    { ...checked, fingerprint: 'a'.repeat(63) }, { ...checked, known: true }, { ...checked, kind: 'correction' }]) {
    assert.equal(validObservations([value]), false);
  }
  assert.equal(validObservations(null), false);
  assert.equal(validObservations([item, item]), false);
  assert.equal(validObservations([item, checked]), false);
  const list = Array.from({ length: 128 }, (_, index) => observation(index));
  assert.equal(validObservations(list), true);
  assert.equal(validObservations([...list, observation(129)]), false);
});

test('projects isolate records and a run named learning coexists with private files and unchanged retries', t => {
  const p = project(t);
  const other = project(t);
  assert.deepEqual(p.read(), empty());
  assert.deepEqual(readdirSync(p.root).sort(), ['.git', '.gitignore']);
  mkdirSync(join(p.root, '.agents/factory'), { recursive: true, mode: 0o755 });
  const run = join(p.root, '.agents/factory/learning.json');
  writeFileSync(run, 'run record');
  const long = 'a'.repeat(99);
  const observations = ['learning', long + 'b', long + 'c'].map(source => makeObservation(source, 'review', finding));
  const result = p.update(cache => {
    assert.equal(statSync(p.lock).mode & 0o777, 0o600);
    cache.observations.push(...observations);
    return 'stored';
  });
  assert.equal(result, 'stored');
  assert.equal(statSync(p.dir).mode & 0o777, 0o700);
  assert.equal(statSync(p.file).mode & 0o777, 0o600);
  const before = statSync(p.file).ino;
  assert.deepEqual(p.update(cache => cache.observations), observations);
  denied(() => p.update(cache => cache.observations.push({ ...observations[0], example: 'Replacement.' })));
  assert.equal(statSync(p.file).ino, before);
  assert.deepEqual(p.read(), { ...empty(), observations });
  assert.deepEqual(other.read(), empty());
  other.update(cache => cache.observations.push({ ...observations[0], example: 'Different project.' }));
  assert.equal(other.read().observations[0].example, 'Different project.');
  assert.equal(p.read().observations[0].example, finding.example);
  assert.equal(readFileSync(run, 'utf8'), 'run record');
  assert.deepEqual(readdirSync(p.dir), ['cache.json']);
});

test('concurrent processes merge independent observations and marks under the project lock', async t => {
  const p = project(t);
  const worker = `
    import { updateLearningCache } from '${moduleUrl}';
    const [item, mark] = JSON.parse(process.argv[1]);
    updateLearningCache(process.cwd(), cache => {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
      cache.observations.push(item);
      cache.announced.push(mark);
    });
  `;
  const jobs = Array.from({ length: 6 }, (_, index) => [observation(index), hash(index)]);
  await Promise.all(jobs.map(pair => promisify(execFile)(process.execPath,
    ['--input-type=module', '-e', worker, JSON.stringify(pair)], { cwd: p.root })));
  const cache = p.read();
  assert.deepEqual(cache.observations.map(item => item.source).sort(), jobs.map(([item]) => item.source));
  assert.deepEqual(cache.announced.sort(), jobs.map(([, mark]) => mark).sort());
  assert.deepEqual(readdirSync(p.dir), ['cache.json']);
});

test('a busy or replaced lock remains untouched and failure never publishes partial mutations', t => {
  const p = project(t);
  p.append(1);
  const previous = readFileSync(p.file);
  denied(() => p.update(cache => { cache.announced.push(hash('mark')); throw Error('SENTINEL'); }));
  denied(() => p.update(cache => {
    linkSync(p.lock, join(p.root, 'linked-lock'));
    cache.announced.push(hash('mark'));
  }));
  assert.deepEqual(readdirSync(p.dir), ['cache.json']);
  denied(() => p.update(cache => {
    rmSync(p.lock);
    writeFileSync(p.lock, 'foreign', { mode: 0o600 });
    cache.observations.push(observation(2));
  }));
  assert.equal(readFileSync(p.lock, 'utf8'), 'foreign');
  let entered = false;
  denied(() => p.update(() => { entered = true; }));
  assert.equal(entered, false);
  assert.equal(readFileSync(p.lock, 'utf8'), 'foreign');
  assert.deepEqual(readFileSync(p.file), previous);
});

test('oversize, invalid UTF-8, malformed JSON, and invalid caches are never overwritten or quoted', t => {
  const p = project(t);
  p.append(1);
  const original = readFileSync(p.file);
  const malformed = Buffer.from(JSON.stringify({ ...empty(), observations: [{ ...observation(1), example: 'SENTINEL' }] }));
  malformed[malformed.indexOf('SENTINEL')] = 0xff;
  const bad = [
    { ...empty(), version: 2 }, { ...empty(), approved: true }, { version: 1, observations: [] },
    { ...empty(), observations: [observation(1), observation(1)] },
    { ...empty(), observations: [{ ...observation(1), ref: hash('wrong') }] },
    { ...empty(), observations: [{ ...observation(1), example: 'SENTINEL\u202e' }] },
    { ...empty(), observations: Array.from({ length: 129 }, (_, i) => observation(i)) },
    { ...empty(), announced: Array.from({ length: 129 }, (_, i) => hash(i)) },
    { ...empty(), announced: [hash('mark'), hash('mark')] }, { ...empty(), announced: ['F'.repeat(64)] },
  ];
  for (const input of [malformed, '{SENTINEL', JSON.stringify(empty()).padEnd(LIMIT + 1), ...bad.map(value => JSON.stringify(value))]) {
    writeFileSync(p.file, input);
    denied(p.read);
    denied(() => p.append(2));
    assert.deepEqual(readFileSync(p.file), Buffer.from(input));
    assert.deepEqual(readdirSync(p.dir), ['cache.json']);
  }
  renameSync(p.file, join(p.root, 'quarantined'));
  assert.deepEqual(p.read(), empty());
  p.append(1);
  assert.deepEqual(readFileSync(p.file), original);
});

test('every writer requires Git coverage of the directory and all actual destinations without changing ignore rules', t => {
  const p = project(t, '');
  const patterns = [
    '', [store + '/cache.json', store + '/.lock', store + '/.tmp-*'].join('\n'), store + '/*',
    ...['cache.json', '.lock', '.tmp-*'].map(name => store + '/*\n!' + store + '/' + name),
  ];
  for (const rules of patterns) {
    writeFileSync(p.ignoreFile, rules);
    denied(() => p.append(1));
    assert.equal(readFileSync(p.ignoreFile, 'utf8'), rules);
    assert.equal(statSync(p.file, { throwIfNoEntry: false }), undefined);
    assert.equal(statSync(p.lock, { throwIfNoEntry: false }), undefined);
  }
  writeFileSync(p.ignoreFile, store + '/\n');
  p.append(1);
  denied(() => p.update(cache => {
    writeFileSync(p.ignoreFile, '');
    cache.announced.push(hash('marker'));
  }));
  assert.deepEqual(p.read().announced, []);
  assert.deepEqual(readdirSync(p.dir), ['cache.json']);
  writeFileSync(p.ignoreFile, store + '/\n');
  writeFileSync(join(p.dir, 'tracked'), 'SENTINEL');
  p.git('add', '-f', '--', store + '/tracked');
  rmSync(join(p.dir, 'tracked'));
  denied(() => p.append(2));
  assert.deepEqual(p.read().observations, [observation(1)]);
});

test('missing Git or repository blocks writes with a fixed diagnostic and no side effects', t => {
  const p = project(t);
  const code = `
    import { updateLearningCache } from '${moduleUrl}';
    try { updateLearningCache(process.cwd(), cache => cache.announced.push('a'.repeat(64))); }
    catch (error) { process.stdout.write(error.message); }
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code],
    { cwd: p.root, encoding: 'utf8', env: { ...process.env, PATH: join(p.root, 'SENTINEL') } });
  assert.equal(child.status, 0);
  assert.equal(child.stdout, 'learning cache is unavailable or invalid');
  assert.equal(child.stderr, '');
  rmSync(join(p.root, '.git'), { recursive: true });
  denied(() => p.append(1));
  assert.deepEqual(readdirSync(p.root), ['.gitignore']);
  assert.deepEqual(p.read(), empty());
});

test('read and write refuse linked ancestors, linked or nonregular cache files and insecure modes', t => {
  const p = project(t);
  p.append(1);
  const original = readFileSync(p.file);
  const target = join(p.root, 'SENTINEL');
  const refuse = () => { denied(p.read); denied(() => p.append(2)); };
  for (const path of [join(p.root, '.agents'), join(p.root, '.agents/factory'), p.dir, p.file]) {
    renameSync(path, target);
    symlinkSync(target, path);
    refuse();
    rmSync(path);
    renameSync(target, path);
    const mode = statSync(path).mode & 0o777;
    chmodSync(path, path === p.file ? 0o644 : path === p.dir ? 0o755 : 0o777);
    refuse();
    chmodSync(path, mode);
  }
  const sibling = project(t);
  symlinkSync(p.root, join(sibling.root, 'alias'));
  denied(() => readLearningCache(join(sibling.root, 'alias')));
  denied(() => updateLearningCache(join(sibling.root, 'alias'), () => {}));
  linkSync(p.file, target);
  refuse();
  assert.deepEqual(readFileSync(target), original);
  rmSync(target);
  renameSync(p.file, target);
  mkdirSync(p.file);
  refuse();
  rmSync(p.file, { recursive: true });
  renameSync(target, p.file);
  writeFileSync(target, 'foreign', { mode: 0o600 });
  for (const link of [linkSync, symlinkSync]) {
    link(target, p.lock);
    denied(() => p.append(2));
    assert.equal(readFileSync(p.lock, 'utf8'), 'foreign');
    rmSync(p.lock);
  }
  assert.deepEqual(readFileSync(p.file), original);
});

test('both lists evict the oldest entries first when their count exceeds 128', t => {
  const p = project(t);
  const observations = Array.from({ length: 132 }, (_, i) => observation(i));
  const announced = Array.from({ length: 130 }, (_, i) => hash(i));
  assert.ok(bytes({ version: 1, observations, announced }) < LIMIT);
  p.update(cache => {
    cache.observations.push(...observations);
    cache.announced.push(...announced);
  });
  assert.deepEqual(p.read(), { version: 1, observations: observations.slice(-128), announced: announced.slice(-128) });
  denied(() => p.update(cache => cache.announced.push(announced.at(-1))));
});

test('UTF-8 eviction drops old marks first, retaining the latest mark or observation at the 64 KiB boundary', t => {
  const p = project(t);
  const observations = Array.from({ length: 100 }, (_, index) => ({ ...observation(index), example: 'é'.repeat(80) }));
  let room = LIMIT - bytes({ ...empty(), observations });
  for (const item of observations) {
    const n = Math.min(240 - item.reason.length, room);
    item.reason += 'x'.repeat(n);
    room -= n;
  }
  assert.equal(room, 0);
  p.update(cache => {
    cache.announced.push(hash(1), hash(2));
    cache.observations.push(...observations.slice(0, -1));
  });
  assert.equal(p.read().announced.length, 2);
  p.update(cache => cache.observations.push(observations.at(-1)));
  assert.equal(statSync(p.file).size, LIMIT);
  assert.deepEqual(p.read(), { ...empty(), observations });
  p.update(cache => cache.announced.push(hash(3)));
  assert.deepEqual(p.read(), { version: 1, observations: observations.slice(1), announced: [hash(3)] });
  const large = makeObservation('last', 'review', { ...finding, example: '🙂'.repeat(240) });
  p.update(cache => cache.observations.push(large));
  const saved = p.read();
  assert.deepEqual(saved.announced, []);
  assert.deepEqual(saved.observations, [...observations.slice(101 - saved.observations.length), large]);
  assert.ok(statSync(p.file).size <= LIMIT);
  const nextOldest = observations[100 - saved.observations.length];
  assert.ok(bytes({ ...saved, observations: [nextOldest, ...saved.observations] }) > LIMIT);
});
