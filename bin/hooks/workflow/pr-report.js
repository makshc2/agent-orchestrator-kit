import { cliMessages } from '../../../scripts/factory-cli-messages.mjs';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep, isAbsolute } from 'node:path';

import { listPrimaryRecords } from '../store.js';
import { readVerifierConfig, validSuccess } from './evidence.js';
import { currentNarrowTools, fingerprint } from './fingerprint.js';

// Read-only PR evidence report: one v1 snapshot rendered as Markdown or JSON.
// Never runs checks, never writes state, never contacts a provider.

export const REPORT_VERSION = 1;
export const CHECK_STATUSES = Object.freeze(['PASS', 'FAIL', 'TIMEOUT', 'STALE', 'SKIPPED', 'UNAVAILABLE']);
const QUALITY_STATUSES = new Set(CHECK_STATUSES);
const QUALITY_SCOPES = new Set(['full', 'narrowed', 'unknown']);
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const FINDING_STATES = new Set(['open', 'resolved']);
const CHANGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const REVIEW_TOKEN = /^[A-Za-z][A-Za-z -]{0,40}$/;

export class ReportInputError extends Error {}

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const nonEmpty = (value) => typeof value === 'string' && value.trim() !== '';

function fail(message) {
  throw new ReportInputError(message);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

// --- target -------------------------------------------------------------------------------

export function resolveActiveChange(projectDir, name) {
  const changesRoot = resolve(projectDir, 'openspec', 'changes');
  if (typeof name !== 'string' || !CHANGE_NAME.test(name) || name.includes('..') || name === 'archive') {
    fail(`invalid change name: ${JSON.stringify(String(name ?? '')).slice(0, 96)}`);
  }
  const changeDir = resolve(changesRoot, name);
  const rel = relative(changesRoot, changeDir);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || rel.includes(sep)) fail(`change escapes the changes root: ${name}`);
  let isDir = false;
  try {
    isDir = statSync(changeDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw Object.assign(new ReportInputError(`no active change named ${name}`), { code: 'NO_ACTIVE_CHANGE' });
  return changeDir;
}

// --- 1.2 scoped verification data ---------------------------------------------------------

export async function readScopedEvidence({ projectDir, ids, changeId }) {
  return listPrimaryRecords({ projectDir, scope: { ...ids, changeId }, namespace: 'verification-evidence' });
}

// --- 1.3 classification -------------------------------------------------------------------

const differs = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== b;

export function classifyRecord(entry, current) {
  const key = entry.key;
  if (!entry.ok) {
    return { key, status: 'UNAVAILABLE', outcome: null, scope: 'unknown', accepted: false, reason: 'unreadable-record' };
  }
  const record = entry.value;
  const outcome = typeof record.status === 'string' ? record.status : null;
  const scope = record.scope?.mode === 'narrowed' ? 'narrowed' : record.scope?.mode === 'full' ? 'full' : 'unknown';
  const base = { key, outcome, scope, accepted: outcome === 'accepted-preexisting-failure' };
  if (outcome === 'skipped-no-command') return { ...base, status: 'SKIPPED', reason: 'no-test-command' };

  const pre = record.inputDigest ?? null;
  const post = record.postDigest ?? null;
  const now = current.digest ?? null;
  const drift = current.staleTools?.has(key) || record.unstable === true
    || differs(pre, post)
    || differs(pre, now)
    || differs(post, now)
    || differs(record.baseDigest, current.baseDigest);
  if (drift) {
    const reason = differs(record.baseDigest, current.baseDigest) ? 'command-changed'
      : record.unstable === true || differs(pre, post) ? 'concurrent-change' : 'inputs-changed';
    return { ...base, status: 'STALE', reason };
  }
  if (outcome === 'not-run') return { ...base, status: 'UNAVAILABLE', reason: 'not-run' };
  const fresh = current.unstable !== true && nonEmpty(pre) && nonEmpty(post) && nonEmpty(now);
  if (!fresh) return { ...base, status: 'UNAVAILABLE', reason: current.unstable ? 'current-read-unstable' : 'missing-fingerprint' };
  if (outcome === 'timeout') return { ...base, status: 'TIMEOUT', reason: 'timeout' };
  if (outcome === 'failed') return { ...base, status: 'FAIL', reason: 'failed' };
  if (outcome === 'accepted-preexisting-failure') return { ...base, status: 'FAIL', reason: 'accepted-preexisting-failure' };
  if (outcome === 'full' || outcome === 'narrowed') {
    if (!validSuccess(record, { ...current, key })) return { ...base, status: 'UNAVAILABLE', reason: 'invalid-success' };
    return { ...base, scope: outcome, evidenceId: record.evidenceId, status: 'PASS', reason: outcome === 'full' ? 'passed-full' : 'passed-narrowed' };
  }
  return { ...base, status: 'UNAVAILABLE', reason: 'unknown-outcome' };
}

export function classifyChecks(entries, current) {
  const checks = entries.map((entry) => classifyRecord(entry, current));
  if (checks.length === 0 && nonEmpty(current.baseCommand)) {
    checks.push({ key: 'configured', outcome: null, scope: 'unknown', accepted: false, status: 'UNAVAILABLE', reason: 'no-evidence' });
  }
  return checks.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// --- 2.1 traceability ---------------------------------------------------------------------

export function indexRequirements(changeDir) {
  const specsDir = join(changeDir, 'specs');
  const ids = [];
  let capabilities = [];
  try {
    capabilities = readdirSync(specsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch {
    capabilities = [];
  }
  for (const capability of capabilities) {
    let text = '';
    try {
      text = readFileSync(join(specsDir, capability, 'spec.md'), 'utf8');
    } catch {
      continue;
    }
    let counted = false;
    for (const line of text.split(/\r?\n/)) {
      const section = line.match(/^##\s+(\w+)\s+Requirements\s*$/);
      if (section) {
        counted = section[1] === 'ADDED' || section[1] === 'MODIFIED';
        continue;
      }
      const heading = line.match(/^###\s+Requirement:\s*(.+?)\s*$/);
      if (counted && heading) ids.push(`${capability}#${heading[1]}`);
    }
  }
  return [...new Set(ids)];
}

export function indexTasks(changeDir) {
  let text = '';
  try {
    text = readFileSync(join(changeDir, 'tasks.md'), 'utf8');
  } catch {
    return [];
  }
  const ids = [];
  for (const line of text.split(/\r?\n/)) {
    const task = line.match(/^\s*- \[[ xX]\]\s+(\d+(?:\.\d+)+)\s/);
    if (task) ids.push(task[1]);
  }
  return [...new Set(ids)];
}

function onlyKeys(value, allowed, where) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${where}: unknown field ${JSON.stringify(key).slice(0, 64)}`);
}

export function validateInput(input, { changeId, requirements, tasks, checkKeys }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('input must be a JSON object');
  onlyKeys(input, ['version', 'change', 'links', 'findings'], 'input');
  if (input.version !== REPORT_VERSION) fail(`unsupported input version: ${JSON.stringify(input.version)}`);
  if (input.change !== changeId) fail('input change does not match --change');
  const links = input.links ?? [];
  const findings = input.findings ?? [];
  if (!Array.isArray(links)) fail('links must be an array');
  if (!Array.isArray(findings)) fail('findings must be an array');
  const reqSet = new Set(requirements);
  const taskSet = new Set(tasks);
  const checkSet = new Set(checkKeys);
  const outLinks = links.map((link, index) => {
    const where = `links[${index}]`;
    if (!link || typeof link !== 'object' || Array.isArray(link)) fail(`${where}: must be an object`);
    onlyKeys(link, ['requirement', 'task', 'check'], where);
    for (const field of ['requirement', 'task', 'check']) if (!nonEmpty(link[field])) fail(`${where}.${field}: non-empty string required`);
    if (!reqSet.has(link.requirement)) fail(`${where}.requirement: unknown requirement`);
    if (!taskSet.has(link.task)) fail(`${where}.task: unknown task`);
    if (!checkSet.has(link.check)) fail(`${where}.check: unknown check`);
    return { requirement: link.requirement, task: link.task, check: link.check };
  });
  const seen = new Set();
  const outFindings = findings.map((finding, index) => {
    const where = `findings[${index}]`;
    if (!finding || typeof finding !== 'object' || Array.isArray(finding)) fail(`${where}: must be an object`);
    onlyKeys(finding, ['id', 'severity', 'state', 'summary'], where);
    for (const field of ['id', 'severity', 'state', 'summary']) if (!nonEmpty(finding[field])) fail(`${where}.${field}: non-empty string required`);
    if (!SEVERITIES.includes(finding.severity)) fail(`${where}.severity: use ${SEVERITIES.join('/')}`);
    if (!FINDING_STATES.has(finding.state)) fail(`${where}.state: use open/resolved`);
    if (seen.has(finding.id)) fail(`${where}.id: duplicate finding id`);
    seen.add(finding.id);
    return { id: finding.id, severity: finding.severity, state: finding.state, summary: finding.summary };
  });
  return { links: outLinks, findings: outFindings };
}

// --- 2.2 metrics and session summary ------------------------------------------------------

export function parseQualityLine(handoffText) {
  const unknown = { mode: 'unknown', review: 'unknown', build: null, lint: null, tests: null, scope: 'unknown', counts: {} };
  const text = String(handoffText ?? '');
  const done = text.match(/^## Done\s*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
  if (!done) return unknown;
  const line = done[1].split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]\s+)?`?/, '').replace(/`\s*$/, '').trim())
    .find((l) => l.startsWith('quality:'));
  if (!line) return unknown;
  const parts = line.slice('quality:'.length).trim().split(/\s+/);
  const mode = parts.shift();
  if (mode !== 'quick' && mode !== 'full') return unknown;
  const fields = {};
  for (const part of parts) {
    const kv = part.match(/^(review|build|lint|tests|scope)=(\S+)$/);
    if (!kv || fields[kv[1]] !== undefined) return unknown;
    fields[kv[1]] = kv[2];
  }
  for (const name of ['build', 'lint', 'tests']) if (!QUALITY_STATUSES.has(fields[name])) return unknown;
  if (!QUALITY_SCOPES.has(fields.scope)) return unknown;
  if (!fields.review || !REVIEW_TOKEN.test(fields.review)) return unknown;
  const counts = {};
  for (const name of ['build', 'lint', 'tests']) counts[fields[name]] = (counts[fields[name]] ?? 0) + 1;
  return { mode, review: fields.review, build: fields.build, lint: fields.lint, tests: fields.tests, scope: fields.scope, counts };
}

export function deriveMetrics({ checks, requirements, links, findings }) {
  const byStatus = Object.fromEntries(CHECK_STATUSES.map((status) => [status, 0]));
  for (const check of checks) byStatus[check.status] += 1;
  const openFindings = findings === null ? null : Object.fromEntries(SEVERITIES.map((severity) => [
    severity,
    findings.filter((finding) => finding.state === 'open' && finding.severity === severity).length,
  ]));
  const passing = new Set(checks.filter((check) => check.status === 'PASS').map((check) => check.key));
  const covered = new Set(links.filter((link) => passing.has(link.check)).map((link) => link.requirement));
  const linked = requirements.filter((id) => covered.has(id)).length;
  return {
    checksByStatus: byStatus,
    openFindingsBySeverity: openFindings,
    coverage: { linked, total: requirements.length, ratio: requirements.length === 0 ? null : linked / requirements.length },
  };
}

// --- snapshot -----------------------------------------------------------------------------

export async function buildReport({ projectDir, ids, changeId, input }) {
  const changeDir = resolveActiveChange(projectDir, changeId);
  const verifier = readVerifierConfig(projectDir);
  if (!verifier.ok) fail('verification policy options are invalid');
  const entries = await readScopedEvidence({ projectDir, ids, changeId });
  const current = await fingerprint(projectDir, changeId, verifier.options);
  const staleTools = new Set();
  for (const { key, value } of entries) {
    if (value?.status === 'narrowed' && value.toolRefs &&
        await currentNarrowTools(value.toolRefs, projectDir) !== value.toolDigest) staleTools.add(key);
  }
  const checks = classifyChecks(entries, {
    staleTools,
    ids, changeId,
    digest: current.digest,
    unstable: current.unstable,
    baseDigest: verifier.baseDigest,
    baseCommand: verifier.baseCommand,
  });
  const requirements = indexRequirements(changeDir);
  const tasks = indexTasks(changeDir);
  const supplemental = input === undefined
    ? { links: [], findings: null }
    : validateInput(input, { changeId, requirements, tasks, checkKeys: checks.map((check) => check.key) });
  let handoff = '';
  const handoffPath = join(changeDir, 'handoff.md');
  if (existsSync(handoffPath)) {
    try { handoff = readFileSync(handoffPath, 'utf8'); } catch { handoff = ''; }
  }
  const metrics = deriveMetrics({ checks, requirements, links: supplemental.links, findings: supplemental.findings });
  const gaps = [];
  for (const check of checks) if (check.status !== 'PASS') gaps.push({ kind: 'check', id: check.key, reason: `${check.status.toLowerCase()}:${check.reason}` });
  const passing = new Set(checks.filter((check) => check.status === 'PASS').map((check) => check.key));
  for (const requirement of requirements) {
    const reqLinks = supplemental.links.filter((link) => link.requirement === requirement);
    if (reqLinks.length === 0) gaps.push({ kind: 'requirement', id: requirement, reason: 'unlinked' });
    else if (!reqLinks.some((link) => passing.has(link.check))) gaps.push({ kind: 'requirement', id: requirement, reason: 'no-current-pass' });
  }
  if (supplemental.findings === null) gaps.push({ kind: 'review', id: 'findings', reason: 'unknown' });
  const body = stable({
    version: REPORT_VERSION,
    change: changeId,
    inputDigest: current.digest,
    checks,
    requirements: requirements.map((id) => ({
      id,
      links: supplemental.links.filter((link) => link.requirement === id).map((link) => ({ task: link.task, check: link.check })),
    })),
    tasks,
    links: supplemental.links,
    review: supplemental.findings === null ? { status: 'unknown', findings: [] } : { status: 'provided', findings: supplemental.findings },
    metrics,
    session: parseQualityLine(handoff),
    gaps,
  });
  const latest = await readScopedEvidence({ projectDir, ids, changeId });
  if (JSON.stringify(entries) !== JSON.stringify(latest)) fail('verification evidence changed while building report');
  if (JSON.stringify(verifier) !== JSON.stringify(readVerifierConfig(projectDir))) fail('verification configuration changed while building report');
  return { ...body, reportFingerprint: sha256(JSON.stringify(body)) };
}

// --- 2.3 rendering ------------------------------------------------------------------------

export function escapeMarkdown(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/([\\`*_{}[\]()<>#|~])/g, '\\$1');
}

export function renderJson(report) {
  return `${JSON.stringify(report, null, 2)}\n`;
}

export function renderMarkdown(report, { summarizeChecks = false, messages: m = cliMessages.en } = {}) {
  const e = escapeMarkdown;
  const out = [];
  out.push(`# ${m.title}: ${e(report.change)}`, '');
  out.push(`${m.fingerprint}: \`${report.reportFingerprint}\``, '');
  out.push(`## ${m.current}`, '');
  if (summarizeChecks) {
    const counts = report.metrics.checksByStatus;
    const failed = counts.FAIL + counts.TIMEOUT;
    const unavailable = counts.SKIPPED + counts.STALE + counts.UNAVAILABLE;
    out.push(m.summary.replace(/\{(\d)\}/g, (_, i) => [counts.PASS, failed, unavailable][i]), '');
  }
  if (report.checks.length === 0) out.push(`_${m.empty}_`);
  else {
    out.push(`| ${m.check} | ${m.status} | ${m.scope} | ${m.outcome} | ${m.reason} |`, '| --- | --- | --- | --- | --- |');
    for (const check of report.checks) {
      const reason = check.accepted ? `${check.reason} (${m.accepted})` : check.reason;
      out.push(`| ${e(check.key)} | ${check.status} | ${e(check.scope)} | ${e(check.outcome ?? m.none)} | ${e(reason)} |`);
    }
  }
  out.push('', `## ${m.requirements}`, '');
  const { coverage } = report.metrics;
  out.push(`${m.linked}: ${coverage.linked}/${coverage.total}`, '');
  for (const requirement of report.requirements) {
    const links = requirement.links.map((link) => `${e(link.task)} → ${e(link.check)}`).join(', ');
    out.push(`- ${e(requirement.id)}: ${links || m.unlinked}`);
  }
  out.push('', `## ${m.review}`, '');
  if (report.review.status === 'unknown') out.push(m.unknown);
  else {
    const open = report.metrics.openFindingsBySeverity;
    out.push(`${m.open}: ${Object.entries(open).map(([severity, count]) => `${severity}=${count}`).join(' ')}`, '');
    for (const finding of report.review.findings) out.push(`- ${e(finding.id)} [${e(finding.severity)}, ${e(finding.state)}]: ${e(finding.summary)}`);
  }
  out.push('', `## ${m.counts}`, '');
  out.push(Object.entries(report.metrics.checksByStatus).map(([status, count]) => `${status}=${count}`).join(' '));
  out.push('', `## ${m.history}`, '');
  const s = report.session;
  if (s.mode === 'unknown') out.push(`${m.mode}: ${m.missing}`);
  else out.push(`${m.mode}: ${s.mode} · review=${e(s.review)} build=${s.build} lint=${s.lint} tests=${s.tests} scope=${s.scope}`);
  out.push('', `## ${m.gaps}`, '');
  if (report.gaps.length === 0) out.push(m.none);
  for (const gap of report.gaps) out.push(`- ${gap.kind} ${e(gap.id)}: ${e(gap.reason)}`);
  return `${out.join('\n')}\n`;
}
