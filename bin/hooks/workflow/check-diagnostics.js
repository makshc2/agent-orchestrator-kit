import { spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { closed, validKnowledgePath } from '../../project-knowledge.js';

const positive = value => Number.isSafeInteger(value) && value > 0;
const maxJson = 1024 * 1024;

export function testPath(root, file) {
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

function inventory(root) {
  const result = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root, timeout: 10000, maxBuffer: 8 * maxJson, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.error || result.status !== 0 || result.stdout.at(-1) !== 0) return new Set();
  try {
    return new Set(new TextDecoder('utf-8', { fatal: true }).decode(result.stdout).split('\0'));
  } catch { return new Set(); }
}

function contained(base, name) {
  if (typeof name !== 'string' || !name || /[\p{Cc}\p{Cf}]/u.test(name) || name.split(/[\\/]/).includes('..')) return null;
  const file = resolve(base, name);
  const path = relative(base, file);
  return !isAbsolute(path) && !path.startsWith('..' + sep) && path !== '..' ? file : null;
}

function eligible(root, files, base, name) {
  const file = contained(base, name);
  const path = file && testPath(root, file);
  return path && files.has(path) && /[.](test|spec)[.][cm]?[jt]sx?$/.test(path)
    && !/(?:^|\/)(?:node_modules|vendor|dist|build|coverage)(?:\/|$)|secret|password|token|credential|private|api[-_]?key/i.test(path)
    ? path : null;
}

export function browserCommand(command) {
  return (Array.isArray(command) ? command : command.split(/\s+/)).includes('--reporter=json');
}

function shallow(value, depth = 0) {
  return !value || typeof value !== 'object'
    || (depth < 32 && Object.values(value).every(child => shallow(child, depth + 1)));
}

function browserFailures(root, report) {
  if (!Array.isArray(report.errors) || !(report.stats?.unexpected > 0)) return;
  if (report.errors.length) return { infrastructure: true };
  const environment = /browserType\.launch|executable doesn't exist|ECONNREFUSED|ENOTFOUND|ENOENT|EACCES|browser has been closed|interrupted|timed\s*out|timeout/i;
  let infrastructure = false;
  const base = contained(root, report.config?.rootDir);
  if (!base || !lstatSync(root).isDirectory()) return;
  let dir = root;
  for (const segment of relative(root, base).split(sep)) {
    dir = join(dir, segment);
    if (!lstatSync(dir).isDirectory()) return;
  }
  const files = inventory(root);
  const counts = { expected: 0, unexpected: 0, flaky: 0, skipped: 0 };
  const locations = [];
  let retry;
  function visit(suites) {
    if (!Array.isArray(suites)) return false;
    for (const suite of suites) {
      if (suite.suites !== undefined && !visit(suite.suites)) return false;
      if (suite.specs === undefined && suite.suites) continue;
      if (!Array.isArray(suite.specs)) return false;
      for (const spec of suite.specs) {
        if (!Array.isArray(spec.tests)) return false;
        for (const test of spec.tests) {
          if (typeof test.status !== 'string' || !Object.hasOwn(counts, test.status)) return false;
          for (const result of test.results ?? []) {
            const errors = [result.error, ...(result.errors ?? [])];
            if (['timedOut', 'interrupted'].includes(result.status)
                || errors.some(error => typeof error?.message === 'string' && environment.test(stripVTControlCharacters(error.message)))) {
              infrastructure = true;
              return false;
            }
          }
          counts[test.status]++;
          if (test.status !== 'unexpected') continue;
          const results = test.results;
          if (test.expectedStatus !== 'passed' || !Array.isArray(results) || !results.length
              || !results.every((r, i) => r.retry === i && r.status === 'failed')) return false;
          const last = results.at(-1);
          const path = eligible(root, files, base, spec.file);
          if (!path || !Array.isArray(last.errors) || !last.errors.length) return false;
          for (const error of last.errors) {
            const { file, line } = error.location;
            if (!/^(?:Error: )?expect\(/.test(stripVTControlCharacters(error.message).trimStart())
                || !positive(line) || eligible(root, files, base, file) !== path) return false;
            locations.push({ path, line });
            retry ??= last.retry;
          }
        }
      }
    }
    return true;
  }
  if (!visit(report.suites)) return { infrastructure };
  if (!Object.keys(counts).every(key => report.stats[key] === counts[key])) return;
  return { locations, browserProof: { kind: 'playwright-assertion', ...locations[0], retry, unexpected: counts.unexpected } };
}

// Keep draining stdout after the limit. Never parse a prefix as a report.
export function browserOutput(root) {
  const buffer = Buffer.alloc(maxJson);
  let size = 0;
  return {
    push(chunk) {
      if (size + chunk.length <= maxJson) chunk.copy(buffer, size);
      size += chunk.length;
    },
    parse() {
      if (size > maxJson) return;
      try {
        const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
        if (!shallow(report)) return;
        return browserFailures(root, report);
      } catch { return undefined; }
    },
  };
}

export function diagnosticBlock(root, check, ran, assertions, browser, exceptions) {
  const exitCode = Number.isSafeInteger(ran.exitCode) ? ran.exitCode : null;
  const diagnostic = { check, exitCode, category: 'unknown', locations: [], omitted: null };
  const result = { diagnostic };
  if (ran.timedOut) diagnostic.category = 'timeout';
  else if (ran.error || ran.signal || ran.spawned === false || ran.closed === false) diagnostic.category = 'infrastructure';
  else if (exitCode && exitCode > 0) {
    diagnostic.category = 'exit';
    if (exitCode >= 128) return result;
    const parsed = browser?.parse();
    if (parsed?.infrastructure) diagnostic.category = 'infrastructure';
    const candidates = browser ? parsed?.locations : exceptions?.length ? exceptions : assertions;
    if (!candidates?.length) return result;
    diagnostic.category = browser ? 'browser' : exceptions?.length ? 'test-error' : 'assertion';
    if (browser) result.browserProof = parsed.browserProof;
    const files = browser ? null : inventory(root);
    for (const item of candidates) {
      const path = browser ? item.path : eligible(root, files, root, item.path);
      if (path && positive(item.line)) diagnostic.locations.push({ path, line: item.line });
      if (diagnostic.locations.length === 5) break;
    }
    diagnostic.omitted = candidates.length - diagnostic.locations.length;
    while (Buffer.byteLength(JSON.stringify(diagnostic)) > 1024) {
      diagnostic.locations.pop();
      diagnostic.omitted++;
    }
    if (diagnostic.category === 'test-error') {
      if (diagnostic.locations.length) result.exceptionProof = { kind: 'node-test-exception', ...diagnostic.locations[0] };
      else Object.assign(diagnostic, { category: 'exit', omitted: null });
    }
  }
  return result;
}

export function validDiagnostic(root, block) {
  if (!closed(block, ['check', 'exitCode', 'category', 'locations', 'omitted'])
      || !positive(block.check) || !(block.exitCode === null || Number.isSafeInteger(block.exitCode))
      || !['timeout', 'infrastructure', 'assertion', 'browser', 'test-error', 'exit', 'unknown'].includes(block.category)
      || !Array.isArray(block.locations) || block.locations.length > 5
      || Buffer.byteLength(JSON.stringify(block)) > 1024) return false;
  if (!['assertion', 'browser', 'test-error'].includes(block.category)) return !block.locations.length && block.omitted === null;
  if (!positive(block.exitCode) || block.exitCode >= 128 || !Number.isSafeInteger(block.omitted) || block.omitted < 0
      || !(block.locations.length || (block.category === 'assertion' && block.omitted))) return false;
  const files = inventory(root);
  return block.locations.every(item => closed(item, ['path', 'line']) && positive(item.line)
    && typeof item.path === 'string' && eligible(root, files, root, item.path) === item.path);
}
