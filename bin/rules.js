// `rules` command handlers (add-rule-enforcement 3.1). Each returns { status, stdout, stderr }.
//
// Exit codes: 0 ok (including unavailable and skipped checks), 1 blocked check or refused mutation,
// 2 usage error (missing/malformed project slug, option-like value, bad mode). Raw values are never echoed.
// rules check never loads the learning ledger; observe/enforce import rule decisions lazily.
// Handlers take projection/ledger options as a parameter for tests; the CLI passes none.
import { captureDiff } from './rule-diff.js';
import { CHECK_IDS, isCheckId, runCheck } from './rule-checks.js';
import { readProjection } from './rule-projection.js';
import { slug } from './project-knowledge.js';

export const USAGE = 2;
export const OUTCOMES = Object.freeze(['blocked', 'observed', 'unavailable', 'clean', 'skipped']);
const HEX = /^[0-9a-f]{64}$/;
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

const result = (status, stdout = '', stderr = '') => ({ status, stdout, stderr });
const optionLike = (value) => typeof value === 'string' && value.startsWith('-');

// Escapes C0/C1 control characters and backslashes so identifiers and paths cannot drive the terminal.
export function escapeText(value) {
  return String(value).replace(/[\\\x00-\x1f\x7f-\x9f]/g, (ch) => (ch === '\\' ? '\\\\' : `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`));
}

function usageError(command, { project, values = [] }) {
  if (project === undefined) return `rules ${command} requires --project <slug>.`;
  if (optionLike(project) || values.some(optionLike)) return `rules ${command} received an option-like value.`;
  if (!slug(project)) return 'rules project must be a lowercase slug';
  return null;
}

// Missing, empty, malformed, all-zero or unknown bases are gaps (unavailable), never usage errors.
function baseGap(base) {
  if (base === undefined || base === '') return 'base-missing';
  if (!SHA.test(base)) return 'base-invalid';
  if (/^0+$/.test(base)) return 'base-zero';
  return null;
}

export function bindingOutcome(binding, { eligibleFiles, findings }, gaps) {
  if (findings > 0) return binding.mode === 'enforce' ? 'blocked' : 'observed';
  if (gaps.length) return 'unavailable';
  return eligibleFiles > 0 ? 'clean' : 'skipped';
}

const overall = (outcomes) => OUTCOMES.find((o) => outcomes.includes(o)) ?? 'skipped';

function render(report, json) {
  if (json) return JSON.stringify(report, null, 2);
  const lines = [`rules check ${report.project} (${report.source}): ${report.outcome}`];
  for (const gap of report.gaps) lines.push(`  unavailable: ${escapeText(gap.reason)}`);
  for (const b of report.bindings) {
    lines.push(`  ${b.outcome} ${escapeText(b.digest)} ${escapeText(b.check)} ${b.mode} ${escapeText(b.path)}: ` +
      `${b.eligibleFiles} eligible files, ${b.findings} new findings`);
    for (const gap of b.gaps) lines.push(`    unavailable: ${escapeText(gap.reason)}${gap.path === undefined ? '' : ` ${escapeText(gap.path)}`}`);
  }
  return lines.join('\n');
}

// rules check --project <slug> (--staged | --base <sha>) [--json]. Reads the projection fresh each run.
export async function rulesCheck({ project, staged = false, base, json = false } = {}, { cwd = process.cwd(), rulesRoot, fs } = {}) {
  const invalid = usageError('check', { project, values: [base] });
  if (invalid) return result(USAGE, '', invalid);
  if (staged === (base !== undefined)) return result(USAGE, '', 'rules check requires exactly one of --staged or --base <sha>.');
  const source = staged ? 'staged' : 'base';
  const report = { project, source, outcome: 'skipped', gaps: [], bindings: [] };
  const done = () => {
    report.outcome = report.gaps.length && !report.bindings.length ? 'unavailable' : overall(report.bindings.map((b) => b.outcome));
    return result(report.outcome === 'blocked' ? 1 : 0, render(report, json));
  };

  const read = readProjection(project, { ...(rulesRoot ? { root: rulesRoot } : {}), ...(fs ? { fs } : {}), checks: CHECK_IDS });
  if (!read.ok || read.absent) {
    report.gaps.push({ reason: read.ok ? 'projection-absent' : 'projection-invalid' });
    return done();
  }
  const gap = staged ? null : baseGap(base);
  const diffs = new Map();
  for (const binding of read.projection.bindings) {
    if (!diffs.has(binding.path)) {
      diffs.set(binding.path, gap
        ? { candidates: [], gaps: [{ reason: gap }] }
        : await captureDiff({ cwd, scopePath: binding.path, ...(staged ? { staged: true } : { base }) }));
    }
    const diff = diffs.get(binding.path);
    const counts = runCheck(binding.check, diff.candidates);
    report.bindings.push({
      digest: binding.digest,
      check: binding.check,
      mode: binding.mode,
      path: binding.path,
      eligibleFiles: counts.eligibleFiles,
      findings: counts.findings,
      outcome: bindingOutcome(binding, counts, diff.gaps),
      gaps: diff.gaps,
    });
  }
  return done();
}

function mutationError(command, digest, { project, check, base }) {
  const invalid = usageError(command, { project, values: [digest, check, base] });
  if (invalid) return { status: USAGE, message: invalid };
  if (typeof digest !== 'string' || !HEX.test(digest)) return { status: 1, message: 'rule digest must be 64 lowercase hex characters' };
  if (!isCheckId(check)) return { status: 1, message: 'rule check is not registered' };
  return null;
}

// rules observe <digest> --project <slug> --check <id> --base <sha>. Samples outside the lock, then binds in observe.
export async function rulesObserve(digest, { project, check, base } = {}, { cwd = process.cwd(), ledger } = {}) {
  const invalid = mutationError('observe', digest, { project, check, base });
  if (invalid) return result(invalid.status, '', `Rule observation refused: ${invalid.message}`);
  const gap = baseGap(base);
  if (gap) return result(1, '', `Rule observation refused: base unavailable (${gap})`);
  const { protectedState } = await import('./learning-ledger.js');
  const state = protectedState(project, ledger);
  if (!state.ok) return result(1, '', `Rule observation refused: ${state.error}`);
  const draft = state.active.find((item) => item.digest === digest);
  if (!draft) return result(1, '', 'Rule observation refused: rule digest is not active advice');

  const diff = await captureDiff({ cwd, scopePath: draft.scope.path, base });
  const counts = runCheck(check, diff.candidates);
  const summary = `Sample for ${digest} ${check} under ${escapeText(draft.scope.path)}: ${counts.eligibleFiles} eligible files, ${counts.findings} new findings`;
  const gaps = diff.gaps.map((g) => `  unavailable: ${escapeText(g.reason)}${g.path === undefined ? '' : ` ${escapeText(g.path)}`}`);
  const sample = { complete: diff.gaps.length === 0, eligibleFiles: counts.eligibleFiles, findings: counts.findings };

  const { observeRule } = await import('./rule-decisions.js');
  const observed = observeRule({ project, digest, check, sample }, { ...ledger, checks: CHECK_IDS });
  if (!observed.ok) return result(1, '', [summary, ...gaps, `Rule observation refused: ${observed.error}`].join('\n'));
  return result(0, `${summary}\nObserving ${digest} with ${check} for ${project}.`);
}

// rules enforce <digest> --project <slug> --check <id>. Promotes the exact observed pair.
export async function rulesEnforce(digest, { project, check } = {}, { ledger } = {}) {
  const invalid = mutationError('enforce', digest, { project, check });
  if (invalid) return result(invalid.status, '', `Rule enforcement refused: ${invalid.message}`);
  const { enforceRule } = await import('./rule-decisions.js');
  const enforced = enforceRule({ project, digest, check }, { ...ledger, checks: CHECK_IDS });
  if (!enforced.ok) return result(1, '', `Rule enforcement refused: ${enforced.error}`);
  const { files, findings } = enforced.binding;
  return result(0, `Enforcing ${digest} with ${check} for ${project} (sample: ${files} eligible files, ${findings} findings).`);
}
