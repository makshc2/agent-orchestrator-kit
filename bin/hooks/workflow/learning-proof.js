import { createHash } from 'node:crypto';
import { fstatSync, lstatSync, writeSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { closed, validKnowledgePath } from '../../project-knowledge.js';

export const PROOF_MARKER = 'AOK_FACTORY_VERIFY_SESSION';
const MAX_BYTES = 8192;
const MAX_CASES = 16;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
// A shell can translate a signaled test into an ordinary exit of 128 + N.
const testExit = code => positive(code) && code < 128;

function testPath(root, file) {
  if (typeof file !== 'string' || file.split(/[\\/]/).includes('..')) return null;
  const absolute = resolve(root, file);
  const path = relative(root, absolute).split(sep).join('/');
  if (path.length > 180 || !validKnowledgePath(path)) return null;
  try {
    let dir = root;
    for (const part of path.split('/')) {
      if (!lstatSync(dir).isDirectory()) return null;
      dir = join(dir, part);
    }
    const stat = lstatSync(absolute);
    if (stat.isFile() && stat.nlink === 1) return path;
  } catch { /* Missing or unreadable files cannot support a finding. */ }
  return null;
}

// Only the current TAP record needs a title. Keep its hash for later duplicates,
// including a second occurrence that passed or was skipped.
export function tapAssertions(root) {
  const titles = new Map();
  const failures = [];
  const buffer = Buffer.alloc(MAX_BYTES);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let invalid = false;
  let started = false;
  let count = 0;
  let plan = null;
  let tests = null;
  let failed = null;
  let pending = null;
  let awaitingResult = false;
  let diagnostic = null;

  function retain({ title, id, location, failureType, code }) {
    if (failureType !== "'testCodeFailure'" || code !== "'ERR_ASSERTION'") return;
    const match = /^'(.+):([1-9]\d*):([1-9]\d*)'$/.exec(location);
    if (!match || !positive(Number(match[2])) || !positive(Number(match[3]))) return;
    const path = testPath(root, match[1]);
    if (!path) return;
    if (failures.length === MAX_CASES) { invalid = true; return; }
    const check = sha256(JSON.stringify(['node-tap-assertion-v1', path, title]));
    failures.push({ id, value: { check, path, line: Number(match[2]) } });
  }

  function line(text) {
    if (text === 'TAP version 13') {
      if (started) invalid = true;
      started = true;
      return;
    }
    if (!started) return;
    if (diagnostic) {
      if (!diagnostic.open) {
        if (text === '  ---') { diagnostic.open = true; return; }
      } else if (text === '  ...') {
        retain(diagnostic);
      } else if (text.startsWith('  ') && text !== '  ---') {
        const field = /^  (location|failureType|code):(.*)$/.exec(text);
        if (field) {
          const key = field[1];
          diagnostic[key] = Object.hasOwn(diagnostic, key) ? null : field[2].trim();
        }
        return;
      } else invalid = true;
      diagnostic = null;
    }
    const subtest = pending;
    pending = null;
    if (text.startsWith('# Subtest: ')) {
      const title = text.slice('# Subtest: '.length);
      const id = sha256(title);
      titles.set(id, !titles.has(id));
      if (titles.size > 8192 || plan !== null || awaitingResult) invalid = true;
      awaitingResult = true;
      if (title.trim() && !/[\p{Cc}\p{Cf}]|(?:^|\s)#/u.test(title)) pending = { title, id };
      return;
    }
    const result = /^(not ok|ok) ([1-9]\d*) - (.+)$/.exec(text);
    if (result) {
      if (plan !== null || Number(result[2]) !== ++count) invalid = true;
      awaitingResult = false;
      if (result[1] === 'not ok' && result[3] === subtest?.title) diagnostic = subtest;
    } else if (text.startsWith('1..')) {
      if (plan !== null || awaitingResult || text !== '1..' + count) invalid = true;
      plan = count;
    } else if (text.startsWith('# tests ')) {
      // A top-level suite occupies one plan slot but may run many nested tests.
      if (plan === null || tests !== null || !/^# tests [1-9]\d*$/.test(text)) invalid = true;
      tests = Number(text.slice(8));
      if (!positive(tests)) invalid = true;
    } else if (text.startsWith('# fail ')) {
      if (plan === null || failed !== null || !/^# fail [1-9]\d*$/.test(text)) invalid = true;
      failed = Number(text.slice(7));
    } else if (text.startsWith('Bail out!')) invalid = true;
  }

  function push(chunk) {
    try {
      for (let start = 0; !invalid && start < chunk.length;) {
        const end = chunk.indexOf(10, start);
        const limit = end === -1 ? chunk.length : end;
        if (size + limit - start > MAX_BYTES) { invalid = true; return; }
        size += chunk.copy(buffer, size, start, limit);
        if (end === -1) break;
        line(decoder.decode(buffer.subarray(0, size)).replace(/\r$/, ''));
        size = 0;
        start = end + 1;
      }
    } catch { invalid = true; }
  }

  function cases() {
    if (invalid || size || !plan || !positive(failed) || failed < failures.length || failed > (tests ?? plan)) return [];
    return failures.filter(({ id }) => titles.get(id)).map(({ value }) => value);
  }
  return { push, cases };
}

// The binding session is fresh for every reserved verification. Neither the
// marker nor the dedicated descriptor is passed on to the test process.
export function takeProofPipe(root, session) {
  const marker = process.env[PROOF_MARKER];
  delete process.env[PROOF_MARKER];
  if (!marker || marker !== sha256(session)) return null;
  try {
    const fd = fstatSync(3);
    if (!fd.isFIFO() && !fd.isSocket()) return null;
  } catch { return null; }
  const tap = tapAssertions(root);
  return {
    push: tap.push,
    send(change, key, record, ran) {
      try {
        const proof = JSON.stringify({
          change, sessionDigest: marker, key, mode: record.scope.mode,
          baseDigest: record.baseDigest, actualDigest: record.actualDigest,
          inputDigest: record.inputDigest, postDigest: record.postDigest, status: record.status,
          spawned: ran.spawned, closed: ran.closed, error: ran.error, exitCode: ran.exitCode,
          signal: ran.signal, timedOut: ran.timedOut, reused: false, unstable: record.unstable,
          cases: testExit(ran.exitCode) ? tap.cases() : [],
        });
        if (Buffer.byteLength(proof) <= MAX_BYTES) writeSync(3, proof);
      } catch { /* Optional evidence never changes verification. */ }
    },
  };
}

export function confirmedFailure(root, name, session, verification, report, config) {
  const raw = verification.output?.[3];
  if (verification.status !== 0 || verification.error || verification.signal
      || !raw || Buffer.byteLength(raw) > MAX_BYTES || !config.ok || !config.baseCommand.trim()
      || report?.change !== name || !digest(report.inputDigest) || !digest(report.reportFingerprint)
      || !Array.isArray(report.checks)) return null;
  let proof;
  try { proof = JSON.parse(raw); } catch { return null; }
  if (!closed(proof, ['change', 'sessionDigest', 'key', 'mode', 'baseDigest', 'actualDigest',
    'inputDigest', 'postDigest', 'status', 'spawned', 'closed', 'error', 'exitCode', 'signal',
    'timedOut', 'reused', 'unstable', 'cases'])) return null;
  if (proof.change !== name || proof.sessionDigest !== sha256(session)
      || typeof proof.key !== 'string' || !/^[a-f0-9]{16}$/.test(proof.key) || proof.mode !== 'full' || proof.status !== 'failed'
      || proof.baseDigest !== config.baseDigest || proof.actualDigest !== config.baseDigest
      || proof.inputDigest !== report.inputDigest || proof.postDigest !== report.inputDigest
      || proof.spawned !== true || proof.closed !== true || proof.error !== false
      || !testExit(proof.exitCode) || proof.signal !== null || proof.timedOut !== false
      || proof.reused !== false || proof.unstable !== false) return null;
  const matches = report.checks.filter(check => check?.key === proof.key);
  const [check] = matches;
  if (matches.length !== 1 || check.status !== 'FAIL' || check.outcome !== 'failed'
      || check.scope !== 'full' || check.accepted !== false) return null;
  if (!Array.isArray(proof.cases) || !proof.cases.length || proof.cases.length > MAX_CASES
      || !proof.cases.every(item => closed(item, ['check', 'path', 'line']) && digest(item.check)
        && positive(item.line) && typeof item.path === 'string' && testPath(root, item.path) === item.path)) return null;
  return { cases: proof.cases, reportFingerprint: report.reportFingerprint };
}
