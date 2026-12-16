import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { validName } from '../scripts/factory-status.mjs';
import { CANONICAL_ROLE_TOKENS, LIMIT, closed, safe, safeText, slug, validKnowledgePath } from './project-knowledge.js';

const TEXT = ['rule', 'example', 'reason', 'benefit'];
const FINDING = ['topic', 'role', 'path', ...TEXT];
const OBSERVATION = ['source', 'ref', 'kind', ...FINDING];
const CHECK = ['check', 'fingerprint'];
const CHECK_OBSERVATION = [...OBSERVATION, ...CHECK];
const DIRECTORY = '.agents/factory/learning';
const MAX = 128;
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const sha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function normalizeRule(text) {
  return String(text).trim().replace(/\s+/g, ' ').toLowerCase();
}

export function groupKey({ topic, role, path, rule }) {
  return sha256({ topic, role, path, rule: normalizeRule(rule) });
}

export function normalizeFinding(input) {
  if (!closed(input, FINDING)) return null;
  const { topic, path } = input;
  const role = input.role === 'Reviewer' ? 'Spec Reviewer' : input.role;
  if (typeof topic !== 'string' || topic.length > 64 || !slug(topic) || !CANONICAL_ROLE_TOKENS.includes(role)
      || typeof path !== 'string' || path.length > 180 || !validKnowledgePath(path)) return null;
  const finding = { topic, role, path };
  for (const field of TEXT) {
    const value = input[field];
    if (typeof value !== 'string' || value.trim().length > 2 * 240 || /[\p{Cf}\p{Cs}]/u.test(value) || !safeText(value)) return null;
    finding[field] = value.trim();
  }
  return finding;
}

export function makeObservation(source, kind, finding, extra = {}) {
  if (!validName(source) || !safe(source) || !['review', 'correction', 'check'].includes(kind)) return null;
  if (!closed(extra, kind === 'check' ? CHECK : []) || (kind === 'check' && !CHECK.every(key => digest(extra[key])))) return null;
  const fields = normalizeFinding(finding);
  if (!fields) return null;
  const ref = sha256([source, groupKey(fields)]);
  const observation = { source, ref, kind, ...fields };
  if (kind === 'check') Object.assign(observation, { check: extra.check, fingerprint: extra.fingerprint });
  return observation;
}

function uniqueObservations(list, max) {
  if (!Array.isArray(list) || list.length > max) return false;
  const refs = new Set();
  for (const item of list) {
    if (!closed(item, item?.kind === 'check' ? CHECK_OBSERVATION : OBSERVATION)) return false;
    const { source, ref, kind, check, fingerprint, ...finding } = item;
    const expected = makeObservation(source, kind, finding, kind === 'check' ? { check, fingerprint } : {});
    if (!expected || refs.has(ref) || Object.keys(expected).some(key => expected[key] !== item[key])) return false;
    refs.add(ref);
  }
  return true;
}

export function validObservations(list) {
  return uniqueObservations(list, MAX);
}

function validCache(cache, max = MAX) {
  return closed(cache, ['version', 'observations', 'announced']) && cache.version === 1
    && uniqueObservations(cache.observations, max) && Array.isArray(cache.announced) && cache.announced.length <= max
    && new Set(cache.announced).size === cache.announced.length && [...cache.announced].every(digest);
}

function fail() {
  throw Error('learning cache is unavailable or invalid');
}

const stat = path => lstatSync(path, { throwIfNoEntry: false });
const sameFile = (a, b) => a?.dev === b?.dev && a?.ino === b?.ino;
const privateFile = info => info.isFile() && info.nlink === 1 && info.uid === process.geteuid?.() && (info.mode & 0o7777) === 0o600;

function heldFile(path, original) {
  const info = stat(path);
  return sameFile(info, original) && privateFile(info);
}

function directory(root, create = false) {
  const uid = process.geteuid?.();
  const parents = [];
  for (let path = root; dirname(path) !== path; path = dirname(path)) parents.unshift(path);
  for (const path of parents) {
    const info = lstatSync(path);
    // A system temporary directory may be writable with sticky deletion protection.
    const sticky = path !== root && info.uid === 0 && (info.mode & 0o1000);
    if (!info.isDirectory() || ![0, uid].includes(info.uid) || (!sticky && (info.mode & 0o022))) fail();
  }
  let path = root;
  for (const part of DIRECTORY.split('/')) {
    path = join(path, part);
    if (create && !stat(path)) {
      try { mkdirSync(path, { mode: 0o700 }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const info = stat(path);
    if (!info) return null;
    if (!info.isDirectory() || info.uid !== uid || (info.mode & 0o022)) fail();
    if (part === 'learning' && (info.mode & 0o7777) !== 0o700) fail();
  }
  return path;
}

function checkIgnored(root, temp, directoryName = DIRECTORY) {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[key];
  const git = (args, input) => execFileSync('git', args, {
    cwd: root, env, encoding: 'utf8', input, stdio: 'pipe', timeout: 2500, killSignal: 'SIGKILL',
  });
  const paths = directoryName + '\0' + ['cache.json', '.lock', temp].map(name => DIRECTORY + '/' + name + '\0').join('');
  if (git(['ls-files', '-z', '--', DIRECTORY]) || git(['check-ignore', '-z', '--stdin'], paths) !== paths) fail();
}

function readCache(file) {
  const info = stat(file);
  if (!info) return { version: 1, observations: [], announced: [] };
  if (!privateFile(info) || info.size > LIMIT) fail();
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!sameFile(opened, info) || !privateFile(opened)) fail();
    const buffer = Buffer.alloc(LIMIT + 1);
    let size = 0;
    while (size < buffer.length) {
      const count = readSync(fd, buffer, size, buffer.length - size);
      if (!count) break;
      size += count;
    }
    if (size > LIMIT) fail();
    const cache = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
    if (!validCache(cache)) fail();
    return cache;
  } finally {
    closeSync(fd);
  }
}

export function readLearningCache(cwd) {
  try {
    const dir = directory(resolve(cwd));
    return dir ? readCache(join(dir, 'cache.json')) : { version: 1, observations: [], announced: [] };
  } catch {
    fail();
  }
}

function acquire(lock) {
  const deadline = performance.now() + 1000;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      return openSync(lock, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST' || performance.now() >= deadline) fail();
      const info = stat(lock);
      if (info && !privateFile(info)) fail();
      Atomics.wait(wait, 0, 0, 15);
    }
  }
}

// Only remove a file that this writer created and still holds open.
function exclusive(path, fd, work) {
  try {
    const info = fstatSync(fd);
    try {
      if (!privateFile(info)) fail();
      return work(info, fd);
    } finally {
      if (sameFile(stat(path), info)) unlinkSync(path);
    }
  } finally {
    closeSync(fd);
  }
}

function trimToLimits(cache, retained) {
  const { observations, announced } = cache;
  for (const list of [observations, announced]) list.splice(0, Math.max(0, list.length - MAX));
  let bytes = Buffer.byteLength(JSON.stringify(cache)) + 1;
  while (bytes > LIMIT) {
    const list = announced.length > retained ? announced : observations;
    if (!list.length) fail();
    bytes -= Buffer.byteLength(JSON.stringify(list.shift())) + (list.length ? 1 : 0);
  }
}

// Every digest has the same encoded size. Preview eviction under the writer's
// lock so a displayed revision can be reproduced from the committed cache.
export function observationsWithMark(cache, digest) {
  const preview = { ...cache, announced: [...cache.announced, digest], observations: [...cache.observations] };
  trimToLimits(preview, 1);
  return preview.observations;
}

function serialize(cache, oldMarks) {
  if (!validCache(cache, Infinity)) fail();
  const { announced } = cache;
  trimToLimits(cache, announced.length && !oldMarks.has(announced.at(-1)) ? 1 : 0);
  return JSON.stringify(cache) + '\n';
}

export function updateLearningCache(cwd, mutate) {
  try {
    const root = resolve(cwd);
    const temp = '.tmp-' + randomUUID();
    // Git needs the trailing slash to recognize a directory before it exists.
    if (!directory(root)) checkIgnored(root, temp, DIRECTORY + '/');
    const dir = directory(root, true);
    checkIgnored(root, temp);
    const lock = join(dir, '.lock');
    const file = join(dir, 'cache.json');
    return exclusive(lock, acquire(lock), held => {
      if (directory(root) !== dir || !heldFile(lock, held)) fail();
      const previous = stat(file);
      const cache = readCache(file);
      const before = JSON.stringify(cache) + '\n';
      const marks = new Set(cache.announced);
      const result = mutate(cache);
      if (typeof result?.then === 'function') fail();
      const body = serialize(cache, marks);
      if (body === before) return result;
      if (directory(root) !== dir || !heldFile(lock, held)) fail();
      checkIgnored(root, temp);
      const path = join(dir, temp);
      exclusive(path, openSync(path, 'wx', 0o600), (created, fd) => {
        writeFileSync(fd, body);
        fsyncSync(fd);
        const current = stat(file);
        if (!heldFile(path, created) || !heldFile(lock, held) || !sameFile(current, previous)
            || (current && (!privateFile(current) || current.ctimeMs !== previous.ctimeMs))) fail();
        renameSync(path, file);
      });
      return result;
    });
  } catch {
    fail();
  }
}
