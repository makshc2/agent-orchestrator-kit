import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function git(...args) {
  return execFileSync('git', ['--no-replace-objects', ...args], {
    stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024,
  });
}

function plan(base, head, specPath) {
  for (const id of [base, head]) {
    requireValid(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(id)
      && git('rev-parse', '--verify', id + '^{commit}').toString().trim() === id, 'Expected full commit IDs');
  }
  const spec = readFileSync(specPath);
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(spec);
  const requirements = markdown.match(/^### Requirement:[ \t]+\S/gm)?.length ?? 0;
  const paths = git('diff', '--no-renames', '--name-only', '-z', base, head, '--');
  let files = 0;
  for (const byte of paths) if (byte === 0) files++;
  requireValid(requirements && files, 'Expected requirements and a nonempty diff');
  const snapshot = createHash('sha256').update(base).update(head).update(spec).digest('hex');
  const reasons = [];
  if (requirements >= 3) reasons.push('requirements>=3');
  if (files >= 5) reasons.push('files>=5');
  const recommendation = reasons.length ? 'Strict' : requirements === 1 && files === 1 ? 'Quick' : 'Standard';
  if (!reasons.length) reasons.push(recommendation === 'Quick' ? 'single-requirement-and-file' : 'multiple-below-strict');
  return { snapshot, requirements, files, recommendation, reasons };
}

function fields(record, names) {
  requireValid(record && typeof record === 'object' && !Array.isArray(record)
    && Object.keys(record).length === names.length && names.every(key => Object.hasOwn(record, key)),
    'Invalid fields');
}

const validId = id => typeof id === 'string' && id.trim() && id.trim() === id;
const validCost = value => value === null || (Number.isFinite(value) && value >= 0);
const validCount = value => value === null || (Number.isSafeInteger(value) && value >= 0);
const roles = ['baseline', 'requirements', 'architecture'];

function measureEffort(snapshot, telemetry, reviews) {
  fields(telemetry, ['snapshot', ...roles, 'consolidation']);
  requireValid(telemetry.snapshot === snapshot, 'Stale telemetry snapshot');
  const counters = ['tokens', 'durationMs'];
  const measures = [...counters, 'costUsd'];
  const result = { snapshot };
  for (const role of [...roles, 'consolidation']) {
    const row = telemetry[role];
    const consolidation = role === 'consolidation';
    fields(row, consolidation ? measures : counters);
    requireValid(validCount(row.tokens) && validCount(row.durationMs), 'Invalid telemetry counter');
    if (consolidation) requireValid(validCost(row.costUsd), 'Invalid cost');
    result[role] = consolidation ? row : { ...row, costUsd: reviews[role].costUsd };
  }
  const extra = [result.requirements, result.architecture, result.consolidation];
  result.additional = {};
  for (const key of measures) {
    const values = extra.map(row => row[key]);
    const total = values.includes(null) ? null : values.reduce((sum, value) => sum + value, 0);
    requireValid(key === 'costUsd' ? validCost(total) : validCount(total), 'Telemetry overflow');
    result.additional[key] = total;
  }
  return result;
}

function compare({ snapshot }, input) {
  const required = ['reviews', 'rulings', 'tests', 'budget'];
  fields(input, input?.telemetry === undefined ? required : [...required, 'telemetry']);
  const { reviews, rulings, tests, budget, telemetry } = input;
  fields(reviews, roles);
  requireValid(['pass', 'fail', 'unknown'].includes(tests)
    && ['available', 'exhausted'].includes(budget), 'Invalid test or budget state');
  const reviewers = new Set();
  const issues = new Set();
  for (const role of roles) {
    const review = reviews[role];
    fields(review, ['reviewer', 'snapshot', 'issues', 'costUsd']);
    const { reviewer, costUsd } = review;
    requireValid(validId(reviewer) && !reviewers.has(reviewer) && review.snapshot === snapshot,
      'Repeated reviewer or stale snapshot');
    reviewers.add(reviewer);
    requireValid(validCost(costUsd), 'Invalid cost');
    requireValid(Array.isArray(review.issues) && review.issues.every(validId)
      && new Set(review.issues).size === review.issues.length, 'Invalid issue IDs');
    for (const id of review.issues) issues.add(id);
  }
  fields(rulings, [...issues]);
  const decisions = Object.values(rulings);
  requireValid(decisions.every(value => ['confirmed', 'dismissed', 'disputed'].includes(value)), 'Invalid ruling');
  const confirmed = ids => ids.filter(id => rulings[id] === 'confirmed').sort();
  const baseline = confirmed(reviews.baseline.issues);
  const specialists = confirmed([...new Set([...reviews.requirements.issues, ...reviews.architecture.issues])]);
  const known = new Set(baseline);
  const costs = [reviews.requirements.costUsd, reviews.architecture.costUsd];
  const combined = costs.includes(null) ? null : costs[0] + costs[1];
  requireValid(combined === null || Number.isFinite(combined), 'Cost overflow');
  const result = {
    snapshot, baseline, specialists, specialistsOnly: specialists.filter(id => !known.has(id)),
    costUsd: { baseline: reviews.baseline.costUsd, specialists: combined },
    blocked: tests === 'fail' || decisions.includes('confirmed'),
    humanRequired: budget === 'exhausted' || tests === 'unknown' || decisions.includes('disputed'),
  };
  if (telemetry !== undefined) result.telemetry = measureEffort(snapshot, telemetry, reviews);
  return result;
}

try {
  const [action, base, head, spec, ...extra] = process.argv.slice(2);
  requireValid(spec && ((action === 'plan' && !extra.length) || (action === 'compare' && extra.length === 1)),
    'Expected plan BASE HEAD SPEC or compare BASE HEAD SPEC INPUT.json');
  const current = plan(base, head, spec);
  const result = action === 'plan' ? current : compare(current, JSON.parse(readFileSync(extra[0], 'utf8')));
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
