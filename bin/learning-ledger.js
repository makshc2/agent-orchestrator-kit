import * as nodeFs from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { loadLearningInputs, scanLearning, validDraft } from './learning.js';
import { closed, safeText, slug } from './project-knowledge.js';
import { PROJECTION_ROOT, retireBinding } from './rule-projection.js';

// Fixed on purpose: environment variables and HOME never select the ledger. Tests inject `root` as a parameter.
export const LEDGER_ROOT = '/var/lib/agent-orchestrator';
export const ACTIONS = ['approve', 'reject', 'disable'];
const POSIX = ['linux', 'darwin', 'freebsd', 'openbsd', 'netbsd', 'sunos', 'aix'];
const EVENT = ['seq', 'action', 'digest', 'draft', 'uid', 'time', 'rationale', 'acknowledgements'];
const EVENT_NAME = /^(\d{6})\.json$/;
const EVENT_LIMIT = 256 * 1024;
const LOCK = '.lock';
const HEX = /^[0-9a-f]{64}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

class LedgerError extends Error {}
const fail = (message) => { throw new LedgerError(message); };

function options({ root = LEDGER_ROOT, rulesRoot = PROJECTION_ROOT, uid = process.getuid?.(), platform = process.platform, fs = nodeFs } = {}) {
  return { root, rulesRoot, uid, platform, fs };
}

// Retirement precedes the decision record; if the record then fails, the advice stays active but unbound.
function retire(project, digest, o) {
  const result = retireBinding(project, digest, { root: o.rulesRoot, fs: o.fs, uid: o.uid });
  if (!result.ok) fail(`rule binding retirement failed: ${result.error}`);
}

function stat(fs, path) {
  try {
    return fs.lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
}

// Every component from / to the root must be a real directory owned by root without group/other write access.
function checkRoot(fs, root) {
  const parts = [];
  for (let path = root; ; path = dirname(path)) {
    parts.unshift(path);
    if (dirname(path) === path) break;
  }
  for (const path of parts) {
    const info = stat(fs, path);
    if (!info) fail('learning ledger is not provisioned');
    if (info.isSymbolicLink() || !info.isDirectory()) fail('learning ledger path contains a symlink or non-directory');
    if (info.uid !== 0) fail('learning ledger path is not owned by root');
    if (info.mode & 0o022) fail('learning ledger path is writable by group or others');
  }
}

// Resolves and verifies the project ledger directory. The slug is validated before any path is built.
function authorize(project, opts) {
  const { root, uid, platform, fs } = opts;
  if (!POSIX.includes(platform)) fail('learning ledger is unsupported on this platform');
  if (!slug(project)) fail('learning project must be a lowercase slug');
  if (!Number.isInteger(uid) || uid <= 0) fail('learning decisions require a non-root maintainer account');
  const base = resolve(root);
  checkRoot(fs, base);
  const dir = join(base, project);
  if (dirname(dir) !== base || !dir.startsWith(base + sep)) fail('learning project must be a lowercase slug');
  const info = stat(fs, dir);
  if (!info) fail('learning ledger for this project is not provisioned');
  if (info.isSymbolicLink() || !info.isDirectory()) fail('learning project ledger is not a directory');
  if (info.uid !== uid) fail('learning project ledger is not owned by this account');
  if ((info.mode & 0o777) !== 0o700) fail('learning project ledger must have mode 0700');
  return dir;
}

function validEvent(event, seq) {
  return closed(event, EVENT) && event.seq === seq && ACTIONS.includes(event.action) &&
    typeof event.digest === 'string' && HEX.test(event.digest) && validDraft(event.draft, event.digest) &&
    Number.isInteger(event.uid) && event.uid > 0 && typeof event.time === 'string' && TIME.test(event.time) &&
    safeText(event.rationale) && Array.isArray(event.acknowledgements) && event.acknowledgements.every(slug) &&
    new Set(event.acknowledgements).size === event.acknowledgements.length;
}

function readEvent(fs, path) {
  const info = stat(fs, path);
  if (!info || info.isSymbolicLink() || !info.isFile() || info.size > EVENT_LIMIT) return undefined;
  try {
    return JSON.parse(fs.readFileSync(path, 'utf8'));
  } catch {
    return undefined;
  }
}

// Folds events in order: approval replaces same-key active advice, rejection keeps it, disable closes it.
function fold(history) {
  const active = new Map();
  const decided = new Set();
  for (const event of history) {
    if (event.action === 'disable') {
      if (active.get(event.draft.key)?.digest !== event.digest) return null;
      active.delete(event.draft.key);
    } else {
      if (decided.has(event.digest)) return null;
      if (event.action === 'approve') active.set(event.draft.key, event.draft);
    }
    decided.add(event.digest);
  }
  return { active: [...active.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), decided: [...decided].sort() };
}

function readHistory(fs, dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    fail('learning ledger history is unreadable');
  }
  const numbers = [];
  for (const name of names) {
    if (name === LOCK || name.startsWith('.tmp-')) continue;
    const match = EVENT_NAME.exec(name);
    if (!match) fail('learning ledger history contains an unexpected entry');
    numbers.push(Number(match[1]));
  }
  numbers.sort((a, b) => a - b);
  if (numbers.some((n, index) => n !== index + 1)) fail('learning ledger history is discontinuous');
  const history = numbers.map((n) => {
    const event = readEvent(fs, join(dir, `${String(n).padStart(6, '0')}.json`));
    if (!validEvent(event, n)) fail(`learning ledger event ${n} is malformed`);
    return event;
  });
  const state = fold(history);
  if (!state) fail('learning ledger history is inconsistent');
  return { history, ...state };
}

function withLock(fs, dir, work) {
  const lock = join(dir, LOCK);
  let fd;
  try {
    fd = fs.openSync(lock, 'wx', 0o600);
  } catch {
    fail('learning ledger is locked by another decision');
  }
  try {
    fs.closeSync(fd);
    return work();
  } finally {
    try { fs.unlinkSync(lock); } catch { /* lock already gone */ }
  }
}

function append(fs, dir, event, encoded) {
  const name = `${String(event.seq).padStart(6, '0')}.json`;
  const target = join(dir, name);
  if (stat(fs, target)) fail('learning ledger history is discontinuous');
  const temp = join(dir, `.tmp-${name}-${process.pid}`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, encoded);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  } catch {
    try { fs.unlinkSync(temp); } catch { /* best effort */ }
    fail('learning ledger write failed');
  }
}

function guard(work) {
  try {
    return { ok: true, ...work() };
  } catch (error) {
    if (error instanceof LedgerError) return { ok: false, error: error.message };
    return { ok: false, error: 'learning ledger operation failed' };
  }
}

// { ok, history, active, decided } or { ok: false, error }.
export function listLedger(project, opts) {
  return guard(() => {
    const o = options(opts);
    return readHistory(o.fs, authorize(project, o));
  });
}

// Active drafts and every decided digest (active included) for a protected scan: { ok, active, decided } or { ok: false, error }.
export function protectedState(project, opts) {
  return guard(() => {
    const o = options(opts);
    const { active, decided } = readHistory(o.fs, authorize(project, o));
    return { active, decided };
  });
}

// { ok, event } or { ok: false, error }. Approve/reject recompute drafts from projectRoot inputs under the lock.
export function decide(action, digest, reason, acks = [], {
  project, projectRoot, roles, evidence, evidenceDigest, now = () => new Date(), ...ledger
} = {}) {
  return guard(() => {
    const o = options(ledger);
    if (!ACTIONS.includes(action)) fail('learning action must be approve, reject or disable');
    if (typeof digest !== 'string' || !HEX.test(digest)) fail('learning digest must be 64 lowercase hex characters');
    if (!safeText(reason)) fail('learning decision requires a safe reason of 1-240 characters');
    if (!Array.isArray(acks) || !acks.every(slug) || new Set(acks).size !== acks.length) fail('learning acknowledgements must be unique entry ids');
    const dir = authorize(project, o);
    return withLock(o.fs, dir, () => {
      const state = readHistory(o.fs, dir);
      let draft;
      if (action === 'disable') {
        if (evidence !== undefined || evidenceDigest !== undefined) fail('disable takes no evidence');
        draft = state.active.find((item) => item.digest === digest);
        if (!draft) fail('learning digest is not active advice');
        if (acks.length) fail('learning acknowledgements are not required for this decision');
      } else {
        if (state.decided.includes(digest)) fail('learning digest was already decided');
        const inputs = loadLearningInputs(projectRoot, roles, { project, evidence });
        if (inputs.error) fail(inputs.error);
        if ((inputs.requiresEvidenceDigest || evidenceDigest !== undefined) && inputs.evidenceDigest !== evidenceDigest) {
          fail('learning evidence digest is missing or changed. Repeat the protected scan.');
        }
        const match = scanLearning(inputs.incidents, inputs.knowledge, { active: state.active, decided: state.decided })
          .find((item) => item.draft.digest === digest);
        if (!match) fail('learning digest does not match a current pending draft');
        draft = match.draft;
        const required = action === 'approve' ? match.comparison.acknowledgements : [];
        if (action === 'approve' && (match.comparison.duplicates.length || match.comparison.conflicts.length)) {
          fail('learning draft has duplicates or conflicts');
        }
        if (acks.some((id) => !required.includes(id))) fail('learning acknowledgements include ids that are not required');
        if (required.some((id) => !acks.includes(id))) fail('learning approval requires acknowledgement of overlapping registry entries');
      }
      const event = {
        seq: state.history.length + 1,
        action,
        digest,
        draft,
        uid: o.uid,
        time: now().toISOString(),
        rationale: reason.trim(),
        acknowledgements: [...acks].sort(),
      };
      // Refuse an unreadable event before retiring a live binding.
      const encoded = Buffer.from(JSON.stringify(event, null, 2) + '\n');
      if (encoded.length > EVENT_LIMIT) fail('learning event exceeds 256 KiB');
      if (!validEvent(event, event.seq) || event.seq > 999999) fail('invalid learning event');
      if (action === 'disable') retire(project, digest, o);
      if (action === 'approve') {
        const predecessor = state.active.find((item) => item.key === draft.key);
        if (predecessor) retire(project, predecessor.digest, o);
      }
      append(o.fs, dir, event, encoded);
      return { event };
    });
  });
}

// Runs work({ active, decided, uid }) under the authorized project lock. Used by rule decisions.
export function withProtectedState(project, opts, work) {
  return guard(() => {
    const o = options(opts);
    const dir = authorize(project, o);
    return withLock(o.fs, dir, () => {
      const { active, decided } = readHistory(o.fs, dir);
      const result = work({ active, decided, uid: o.uid });
      if (result && result.ok === false) fail(result.error);
      return result ?? {};
    });
  });
}
