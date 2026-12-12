// Scoped Git inputs for rule checks (add-rule-enforcement 1.1).
//
// captureDiff({ cwd, scopePath, staged: true })      HEAD (empty tree if unborn) to index
// captureDiff({ cwd, scopePath, base: '<full sha>' }) base commit to HEAD
//   -> { candidates: [{ path, oldPath, status, before, after, added }], gaps: [{ reason, path? }] }
//
// candidates: touched regular text files whose new path equals scopePath or is a descendant of it.
//   before is '' when the file is created, enters scope by rename/copy, or its predecessor is
//   binary or not a regular file. added = addedLines(before, after).
// gaps: reason codes from GAP_REASONS. A gap never throws; complete pairs are still returned.
// Only an invalid scopePath (a caller bug) throws a TypeError.
//
// Git runs through spawn with an argv array and no shell, no textconv and no external diff.
// Paths are never passed to Git; scope filtering happens on raw NUL-delimited records.
import { spawn } from 'node:child_process';

export const LIMITS = Object.freeze({
  argvBytes: 8 * 1024,
  timeoutMs: 5000,
  outputBytes: 1024 * 1024,
  records: 256,
  blobBytes: 16 * 1024 * 1024,
});
export const BINARY_PROBE = 8000;
export const GAP_REASONS = Object.freeze([
  'argv-limit', 'timeout', 'output-limit', 'git-failed', 'malformed-record', 'unmerged',
  'base-missing', 'base-invalid', 'base-zero', 'head-missing', 'record-limit', 'blob-limit', 'read-failed',
]);

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HEADER = /^:([0-7]{6}) ([0-7]{6}) ([0-9a-f]{40,64}) ([0-9a-f]{40,64}) ([A-Z])(\d{0,3})$/;
const REGULAR = new Set(['100644', '100755']);
const GIT_ENV = { GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', GIT_EXTERNAL_DIFF: '', GIT_PAGER: 'cat' };

export function argvBytes(args) {
  return ['git', ...args].reduce((sum, arg) => sum + Buffer.byteLength(String(arg)) + 1, 0);
}

// Returns { ok, stdout: Buffer, truncated, reason? }. reason is a GAP_REASONS code when !ok.
export function runGit(args, { cwd, input, limits = LIMITS } = {}) {
  if (argvBytes(args) > limits.argvBytes) return Promise.resolve({ ok: false, stdout: Buffer.alloc(0), truncated: false, reason: 'argv-limit' });
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', args, { cwd, shell: false, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ENV } });
    } catch {
      resolve({ ok: false, stdout: Buffer.alloc(0), truncated: false, reason: 'git-failed' });
      return;
    }
    const out = [];
    let outLen = 0;
    let errLen = 0;
    let truncated = false;
    let timedOut = false;
    let done = false;
    const finish = (result) => { if (!done) { done = true; clearTimeout(timer); resolve(result); } };
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, limits.timeoutMs);
    child.stdout.on('data', (chunk) => {
      if (truncated) return;
      const room = limits.outputBytes - outLen;
      if (chunk.length > room) {
        out.push(chunk.subarray(0, room));
        outLen += room;
        truncated = true;
        child.kill('SIGKILL');
      } else {
        out.push(chunk);
        outLen += chunk.length;
      }
    });
    child.stderr.on('data', (chunk) => {
      errLen += chunk.length;
      if (errLen > limits.outputBytes) { truncated = true; child.kill('SIGKILL'); }
    });
    child.stdin.on('error', () => {});
    child.on('error', () => finish({ ok: false, stdout: Buffer.concat(out), truncated, reason: 'git-failed' }));
    child.on('close', (code) => {
      const stdout = Buffer.concat(out);
      if (timedOut) finish({ ok: false, stdout, truncated, reason: 'timeout' });
      else if (truncated) finish({ ok: false, stdout, truncated, reason: 'output-limit' });
      else if (code !== 0) finish({ ok: false, stdout, truncated, reason: 'git-failed' });
      else finish({ ok: true, stdout, truncated });
    });
    child.stdin.end(input ?? '');
  });
}

const splitLines = (text) => {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));
};

// Line-multiset difference: every line of after (trailing CR stripped) not matched one-to-one by
// a line of before. A moved old line adds nothing; a duplicated old line counts once as new.
export function addedLines(before, after) {
  const pool = new Map();
  for (const line of splitLines(before)) pool.set(line, (pool.get(line) ?? 0) + 1);
  const added = [];
  for (const line of splitLines(after)) {
    const left = pool.get(line) ?? 0;
    if (left > 0) pool.set(line, left - 1);
    else added.push(line);
  }
  return added;
}

const isBinary = (buffer) => buffer.subarray(0, BINARY_PROBE).includes(0);

function normalizeScope(scopePath) {
  if (typeof scopePath !== 'string' || scopePath === '' || scopePath.includes('\0')) throw new TypeError('scopePath must be a non-empty repository-relative path');
  const trimmed = scopePath.replace(/\/+$/, '');
  if (trimmed === '' || trimmed.startsWith('/') || trimmed.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new TypeError('scopePath must be a normalized repository-relative path');
  }
  return trimmed;
}

const inScope = (path, scope) => path === scope || path.startsWith(`${scope}/`);

// Parses NUL-delimited raw records. When the stream was truncated, an incomplete trailing record
// is dropped silently (the truncation itself is already a gap); otherwise it is malformed.
export function parseRawRecords(buffer, { truncated = false } = {}) {
  const fields = buffer.toString('utf8').split('\0');
  const complete = truncated ? fields.slice(0, -1) : fields;
  if (!truncated && complete[complete.length - 1] === '') complete.pop();
  const records = [];
  let i = 0;
  while (i < complete.length) {
    const match = HEADER.exec(complete[i]);
    if (!match) return { records, malformed: true };
    const [, oldMode, newMode, oldOid, newOid, status, score] = match;
    const paths = status === 'R' || status === 'C' ? 2 : 1;
    if (i + paths >= complete.length) return { records, malformed: !truncated };
    const names = complete.slice(i + 1, i + 1 + paths);
    if (names.some((name) => name === '')) return { records, malformed: true };
    records.push({ oldMode, newMode, oldOid, newOid, status, score, oldPath: names[0], path: names[paths - 1] });
    i += 1 + paths;
  }
  return { records, malformed: false };
}

const DIFF_FLAGS = ['-z', '-M', '--raw', '--no-abbrev', '--no-textconv', '--no-ext-diff', '--no-color'];

async function resolveRange(cwd, { staged, base }, git) {
  if (staged) {
    const head = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
    let tree;
    if (head.ok) tree = head.stdout.toString().trim();
    else {
      const empty = await git(['hash-object', '-t', 'tree', '--stdin'], '');
      if (!empty.ok) return { gap: empty.reason };
      tree = empty.stdout.toString().trim();
    }
    return { args: ['diff-index', '--cached', ...DIFF_FLAGS, tree] };
  }
  if (typeof base !== 'string' || base === '') return { gap: 'base-missing' };
  if (!SHA.test(base)) return { gap: 'base-invalid' };
  if (/^0+$/.test(base)) return { gap: 'base-zero' };
  const type = await git(['cat-file', '-t', base]);
  if (!type.ok || type.stdout.toString().trim() !== 'commit') return { gap: type.reason === 'timeout' ? 'timeout' : 'base-missing' };
  const head = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  if (!head.ok) return { gap: 'head-missing' };
  return { args: ['diff-tree', '-r', ...DIFF_FLAGS, base, head.stdout.toString().trim()] };
}

export async function captureDiff({ cwd, scopePath, staged = false, base, limits = LIMITS, runner = runGit } = {}) {
  const scope = normalizeScope(scopePath);
  const lim = { ...LIMITS, ...limits };
  const git = (args, input) => runner(args, { cwd, input, limits: lim });
  const candidates = [];
  const gaps = [];
  if (!staged && base === undefined) return { candidates, gaps: [{ reason: 'base-missing' }] };

  const range = await resolveRange(cwd, { staged, base }, git);
  if (range.gap) return { candidates, gaps: [{ reason: range.gap }] };

  const diff = await git(range.args);
  if (!diff.ok) {
    gaps.push({ reason: diff.reason });
    if (!diff.truncated) return { candidates, gaps };
  }
  const parsed = parseRawRecords(diff.stdout, { truncated: diff.truncated });
  if (parsed.malformed) gaps.push({ reason: 'malformed-record' });
  let records = parsed.records;
  if (records.length > lim.records) {
    gaps.push({ reason: 'record-limit' });
    records = records.slice(0, lim.records);
  }

  let budget = lim.blobBytes;
  const readBlob = async (oid) => {
    const size = await git(['cat-file', '-s', oid]);
    if (!size.ok) return { gap: size.reason === 'git-failed' ? 'read-failed' : size.reason };
    const bytes = Number(size.stdout.toString().trim());
    if (!Number.isSafeInteger(bytes) || bytes < 0) return { gap: 'read-failed' };
    if (bytes > lim.outputBytes) return { gap: 'output-limit' };
    if (bytes > budget) return { gap: 'blob-limit' };
    const blob = await git(['cat-file', 'blob', oid]);
    if (!blob.ok) return { gap: blob.reason === 'git-failed' ? 'read-failed' : blob.reason };
    if (blob.stdout.length !== bytes) return { gap: 'read-failed' };
    budget -= bytes;
    return { buffer: blob.stdout };
  };

  for (const record of records) {
    if (!inScope(record.path, scope)) continue;
    if (record.status === 'U') { gaps.push({ reason: 'unmerged', path: record.path }); continue; }
    if (record.status === 'D' || !REGULAR.has(record.newMode)) continue;
    const enters = (record.status === 'R' || record.status === 'C') && !inScope(record.oldPath, scope);
    const hasBefore = record.status !== 'A' && !enters && REGULAR.has(record.oldMode);

    const after = await readBlob(record.newOid);
    if (after.gap) { gaps.push({ reason: after.gap, path: record.path }); continue; }
    if (isBinary(after.buffer)) continue;
    let before = '';
    if (hasBefore) {
      const old = await readBlob(record.oldOid);
      if (old.gap) { gaps.push({ reason: old.gap, path: record.path }); continue; }
      if (!isBinary(old.buffer)) before = old.buffer.toString('utf8');
    }
    const afterText = after.buffer.toString('utf8');
    candidates.push({
      path: record.path,
      oldPath: hasBefore && record.oldPath !== record.path ? record.oldPath : null,
      status: enters ? 'A' : record.status,
      before,
      after: afterText,
      added: addedLines(before, afterText),
    });
  }
  return { candidates, gaps };
}
