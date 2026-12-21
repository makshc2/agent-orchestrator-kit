import { createHash } from 'node:crypto';
import { fstatSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { testPath, browserCommand, browserOutput, diagnosticBlock, validDiagnostic } from './check-diagnostics.js';
import { closed } from '../../project-knowledge.js';

export const PROOF_MARKER = 'AOK_FACTORY_VERIFY_SESSION';
const MAX_BYTES = 8192;
const MAX_CASES = 16;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
// A shell can translate a signaled test into an ordinary exit of 128 + N.
const testExit = code => positive(code) && code < 128;

// Only the current TAP record needs a title. Keep its hash for later duplicates,
// including a second occurrence that passed or was skipped.
export function tapAssertions(root) {
  const titles = new Map();
  let eligible = 0;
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

  // Nested assertions inform the next local repair only. They never create
  // learning identities or expand the set of full verification cases.
  const assertions = [];
  let nested, preceding;
  function observe(text) {
    if (nested) {
      const { indent } = nested;
      if (!nested.open) {
        if (text === indent + '---') { nested.open = true; return; }
      } else if (text === indent + '...') {
        collect(nested);
      } else if (text.startsWith(indent)) {
        field(nested, text.slice(indent.length));
        return;
      }
      nested = null;
    }
    const result = /^( +)not ok [1-9]\d* - (.+)$/.exec(text);
    if (result && preceding === result[1] + '# Subtest: ' + result[2]) nested = { indent: result[1] + '  ' };
    preceding = text;
  }

  function field(record, text) {
    if (record.stack === '|-' && !record.frame) {
      const frame = /^  (?:async )?TestContext[.][^(]+ \((.+):[1-9]\d*:[1-9]\d*\)$/.exec(text);
      if (frame) record.frame = frame[1].startsWith('file:') ? fileURLToPath(frame[1]) : frame[1];
    }
    const match = /^(location|failureType|code|type|stack|exitCode):(.*)$/.exec(text);
    if (!match) return;
    const key = match[1];
    record[key] = Object.hasOwn(record, key) ? null : match[2].trim();
  }

  function collect({ location, failureType, code }) {
    if (failureType !== "'testCodeFailure'" || code !== "'ERR_ASSERTION'" || assertions.length > 8192) return;
    const match = /^'(.+):([1-9]\d*):([1-9]\d*)'$/.exec(location);
    assertions.push({ path: match?.[1], line: Number(match?.[2]) });
  }

  function retain({ title, id, location, failureType, code, type, frame, stack, exitCode }) {
    if (failureType !== "'testCodeFailure'") return;
    // Node also uses ERR_TEST_FAILURE for process crashes. Require a real
    // test body frame in the declared file, never just a failed file/exit.
    const exception = code === "'ERR_TEST_FAILURE'" && type === "'test'" && exitCode === undefined
      && stack === '|-' && frame;
    if (!exception && code !== "'ERR_ASSERTION'") return;
    const match = /^'(.+):([1-9]\d*):([1-9]\d*)'$/.exec(location);
    if (!match || !positive(Number(match[2])) || !positive(Number(match[3]))) return;
    const path = testPath(root, match[1]);
    if (!path || (exception && testPath(root, frame) !== path)) return;
    eligible++;
    // Retain candidates in the bounded title map. A later duplicate (including a pass) disqualifies
    // the whole title. Apply the delivery limit only after validating the complete stream.
    if (titles.get(id) !== true) return;
    if (exception) {
      titles.set(id, { path, line: Number(match[2]) });
      return;
    }
    const check = sha256(JSON.stringify(['node-tap-assertion-v1', path, title]));
    titles.set(id, { check, path, line: Number(match[2]) });
  }

  function line(text) {
    if (text === 'TAP version 13') {
      if (started) invalid = true;
      started = true;
      return;
    }
    if (!started) return;
    if (!diagnostic) observe(text);
    if (diagnostic) {
      if (!diagnostic.open) {
        if (text === '  ---') { diagnostic.open = true; return; }
      } else if (text === '  ...') {
        collect(diagnostic);
        retain(diagnostic);
      } else if (text.startsWith('  ') && text !== '  ---') {
        field(diagnostic, text.slice(2));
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

  function candidates() {
    if (invalid || size || !plan || !positive(failed) || failed < eligible || failed > (tests ?? plan)) return [];
    return [...titles.values()].filter(value => typeof value === 'object');
  }
  const cases = () => candidates().filter(value => value.check).slice(0, MAX_CASES);
  const exceptions = () => candidates().filter(value => !value.check);
  function locations() {
    return !invalid && !size && plan && positive(failed) && failed >= assertions.length
      && failed <= (tests ?? plan) && assertions.length <= 8192 ? assertions : [];
  }
  return { push, cases, locations, exceptions };
}

export function checkOutput(root, command) {
  const browser = browserCommand(command) ? browserOutput(root) : null;
  const tap = browser ? null : tapAssertions(root);
  return {
    push: (browser ?? tap).push,
    finish(ran, check = 1) {
      const cases = testExit(ran.exitCode) && tap ? tap.cases() : [];
      return { cases, ...diagnosticBlock(root, check, ran, tap?.locations(), browser, !cases.length && tap?.exceptions()) };
    },
  };
}

export function proofEnvelope(extended, base) {
  if (Buffer.byteLength(extended) <= MAX_BYTES) return extended;
  return Buffer.byteLength(base) <= MAX_BYTES ? base : null;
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
  let output;
  return {
    start(command) {
      output = checkOutput(root, command);
      return output.push;
    },
    send(change, key, record, ran) {
      try {
        const { cases, ...extra } = output.finish(ran);
        const base = {
          change, sessionDigest: marker, key, mode: record.scope.mode,
          baseDigest: record.baseDigest, actualDigest: record.actualDigest,
          inputDigest: record.inputDigest, postDigest: record.postDigest, status: record.status,
          spawned: ran.spawned, closed: ran.closed, error: ran.error, exitCode: ran.exitCode,
          signal: ran.signal, timedOut: ran.timedOut, reused: false, unstable: record.unstable,
          cases,
        };
        const proof = proofEnvelope(JSON.stringify({ ...base, ...extra }), JSON.stringify(base));
        if (proof) writeSync(3, proof);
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
  try {
    proof = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch { return null; }
  if (!proof || typeof proof !== 'object') return null;
  const optional = ['diagnostic', 'browserProof', 'exceptionProof'].filter(key => Object.hasOwn(proof, key));
  if (!closed(proof, [...optional, 'change', 'sessionDigest', 'key', 'mode', 'baseDigest', 'actualDigest',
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
  if (!Array.isArray(proof.cases) || proof.cases.length > MAX_CASES
      || !proof.cases.every(item => closed(item, ['check', 'path', 'line']) && digest(item.check)
        && positive(item.line) && typeof item.path === 'string' && testPath(root, item.path) === item.path)) return null;
  const { diagnostic, browserProof, exceptionProof, cases } = proof;
  const result = { cases, reportFingerprint: report.reportFingerprint };
  const valid = validDiagnostic(root, diagnostic) && diagnostic.check === 1 && diagnostic.exitCode === proof.exitCode;
  if (optional.includes('exceptionProof') || diagnostic?.category === 'test-error') {
    if (browserCommand(config.baseCommand) || optional.includes('browserProof') || cases.length || !valid
        || diagnostic.category !== 'test-error' || !closed(exceptionProof, ['kind', 'path', 'line'])
        || exceptionProof.kind !== 'node-test-exception' || exceptionProof.path !== diagnostic.locations[0].path
        || exceptionProof.line !== diagnostic.locations[0].line) return null;
    return { ...result, diagnostic };
  }
  if (browserCommand(config.baseCommand)) {
    if (cases.length || !valid || diagnostic.category !== 'browser'
        || !closed(browserProof, ['kind', 'path', 'line', 'retry', 'unexpected'])
        || browserProof.kind !== 'playwright-assertion' || !positive(browserProof.unexpected)
        || !Number.isSafeInteger(browserProof.retry) || browserProof.retry < 0
        || browserProof.path !== diagnostic.locations[0].path || browserProof.line !== diagnostic.locations[0].line) return null;
    return { ...result, diagnostic };
  }
  if (!cases.length || optional.includes('browserProof') || diagnostic?.category === 'browser') return null;
  return valid && diagnostic.category === 'assertion' ? { ...result, diagnostic } : result;
}
