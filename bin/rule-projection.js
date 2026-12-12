import * as nodeFs from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { closed, slug, validKnowledgePath } from './project-knowledge.js';

// Fixed on purpose: no environment variable or config file selects the projection root. Tests inject `root` and `fs` as parameters.
export const PROJECTION_ROOT = '/var/lib/agent-orchestrator-rules';
export const PROJECTION_FILE = 'rules.json';
export const PROJECTION_LIMIT = 64 * 1024;
export const REGISTERED_CHECKS = Object.freeze(['trailing-space-v1', 'private-import-v1']);
export const MODES = Object.freeze(['observe', 'enforce']);
const HEX = /^[0-9a-f]{64}$/;
const BINDING = ['digest', 'path', 'check', 'mode', 'files', 'findings'];

class ProjectionError extends Error {}
const fail = (message) => { throw new ProjectionError(message); };

function stat(fs, path) {
  try {
    return fs.lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
}

// Returns { absent: true } when a component is missing; throws on any unsafe existing component.
function checkAncestors(fs, root) {
  const parts = [];
  for (let path = root; ; path = dirname(path)) {
    parts.unshift(path);
    if (dirname(path) === path) break;
  }
  for (const path of parts) {
    const info = stat(fs, path);
    if (!info) return { absent: true };
    if (info.isSymbolicLink() || !info.isDirectory()) fail('rule projection path contains a symlink or non-directory');
    if (info.uid !== 0) fail('rule projection path is not owned by root');
    if (info.mode & 0o022) fail('rule projection path is writable by group or others');
  }
  return { absent: false };
}

// Resolves the project directory. { dir, owner } or { dir, absent: true }.
function locate(project, root, fs) {
  if (!slug(project)) fail('rule project must be a lowercase slug');
  const base = resolve(root);
  const dir = join(base, project);
  if (dirname(dir) !== base || !dir.startsWith(base + sep)) fail('rule project must be a lowercase slug');
  if (checkAncestors(fs, base).absent) return { dir, absent: true };
  const info = stat(fs, dir);
  if (!info) return { dir, absent: true };
  if (info.isSymbolicLink() || !info.isDirectory()) fail('rule projection directory is not a directory');
  if (!Number.isInteger(info.uid) || info.uid <= 0) fail('rule projection directory must be owned by a non-root maintainer');
  if ((info.mode & 0o7777) !== 0o755) fail('rule projection directory must have mode 0755');
  return { dir, owner: info.uid };
}

export function validBinding(binding, checks = REGISTERED_CHECKS) {
  return closed(binding, BINDING) && typeof binding.digest === 'string' && HEX.test(binding.digest) &&
    validKnowledgePath(binding.path) && checks.includes(binding.check) && MODES.includes(binding.mode) &&
    Number.isInteger(binding.files) && binding.files > 0 && Number.isInteger(binding.findings) && binding.findings >= 0;
}

export function validProjection(data, project, checks = REGISTERED_CHECKS) {
  if (!closed(data, ['version', 'project', 'bindings']) || data.version !== 1 || data.project !== project) return false;
  if (!Array.isArray(data.bindings) || !data.bindings.every((b) => validBinding(b, checks))) return false;
  return new Set(data.bindings.map((b) => b.digest)).size === data.bindings.length;
}

function readFile(fs, dir, owner, project, checks) {
  const path = join(dir, PROJECTION_FILE);
  const info = stat(fs, path);
  if (!info) return { absent: true };
  if (info.isSymbolicLink() || !info.isFile()) fail('rule projection is not a regular file');
  if (info.nlink !== 1) fail('rule projection must have a single link');
  if (info.uid !== owner) fail('rule projection owner does not match its directory');
  if ((info.mode & 0o7777) !== 0o644) fail('rule projection must have mode 0644');
  if (info.size > PROJECTION_LIMIT) fail('rule projection exceeds 64 KiB');
  let raw;
  try {
    raw = fs.readFileSync(path);
  } catch {
    fail('rule projection is unreadable');
  }
  if (raw.length > PROJECTION_LIMIT) fail('rule projection exceeds 64 KiB');
  let data;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    fail('rule projection is not valid JSON');
  }
  if (!validProjection(data, project, checks)) fail('rule projection is invalid');
  return { projection: data };
}

function guard(work) {
  try {
    return { ok: true, ...work() };
  } catch (error) {
    if (error instanceof ProjectionError) return { ok: false, error: error.message };
    return { ok: false, error: 'rule projection operation failed' };
  }
}

// Fresh read for checks: { ok, absent: true } | { ok, projection } | { ok: false, error }. Never consults the learning ledger.
export function readProjection(project, { root = PROJECTION_ROOT, fs = nodeFs, checks = REGISTERED_CHECKS } = {}) {
  return guard(() => {
    const where = locate(project, root, fs);
    if (where.absent) return { absent: true };
    return readFile(fs, where.dir, where.owner, project, checks);
  });
}

// Atomic replacement by the directory owner: temp file 0644, fsync, rename. { ok } | { ok: false, error }.
export function writeProjection(project, projection, { root = PROJECTION_ROOT, fs = nodeFs, uid = process.getuid?.(), checks = REGISTERED_CHECKS } = {}) {
  return guard(() => {
    if (!Number.isInteger(uid) || uid <= 0) fail('rule projection writes require a non-root maintainer account');
    const where = locate(project, root, fs);
    if (where.absent) fail('rule projection directory is not provisioned');
    if (where.owner !== uid) fail('rule projection directory is not owned by this account');
    if (!validProjection(projection, project, checks)) fail('rule projection is invalid');
    const body = JSON.stringify(projection, null, 2) + '\n';
    if (Buffer.byteLength(body) > PROJECTION_LIMIT) fail('rule projection exceeds 64 KiB');
    readFile(fs, where.dir, where.owner, project, checks);
    const target = join(where.dir, PROJECTION_FILE);
    const temp = join(where.dir, `.tmp-${PROJECTION_FILE}-${process.pid}`);
    let fd;
    try {
      fd = fs.openSync(temp, 'wx', 0o644);
    } catch {
      fail('rule projection write failed');
    }
    try {
      try {
        fs.writeSync(fd, body);
        fs.fchmodSync(fd, 0o644);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temp, target);
    } catch {
      try { fs.unlinkSync(temp); } catch { /* best effort */ }
      fail('rule projection write failed');
    }
    return {};
  });
}

// Removes one digest's binding, preserving peers. Absent projection or unbound digest writes nothing.
// { ok, removed: boolean } | { ok: false, error }.
export function retireBinding(project, digest, opts = {}) {
  const current = readProjection(project, opts);
  if (!current.ok) return current;
  if (current.absent || !current.projection.bindings.some((b) => b.digest === digest)) return { ok: true, removed: false };
  const next = { ...current.projection, bindings: current.projection.bindings.filter((b) => b.digest !== digest) };
  const written = writeProjection(project, next, opts);
  return written.ok ? { ok: true, removed: true } : written;
}
