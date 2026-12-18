import { codexProjection } from '../scripts/factory-projection.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RATES } from '../bin/openai-cost-estimate.js';
import { PLANNING_REPAIRS } from '../scripts/factory-retries.mjs';
import {
  phasePlanFor, phaseRow, readCatalog, supportedPair, validatePhasePlan,
} from '../scripts/factory-phase-models.mjs';
import { forecast } from '../scripts/factory-prompt-plan.mjs';
import { triage } from '../scripts/factory-triage.mjs';

const bundled = { source: 'bundled' };
const executors = { Architect: 'codex', Implementer: 'codex', Reviewer: 'codex' };
const options = { tier: 'Standard', executors, repairs: 1, tokens: 101 };
function quick(files) {
  return { tier: 'Quick', assessment: { signals: { files } }, executors: { Quick: 'codex' }, repairs: 0, tokens: 25000 };
}
const select = input => phasePlanFor(input, bundled);

test('roles use the same deterministic effort policy for preview and retries', () => {
  const simple = select(quick(1));
  const multiple = select(quick(2));
  const standard = select(options);
  const strict = select({ ...options, tier: 'Strict', enhanced: true });
  const pairs = plan => plan.rows.map(row => [row.phase, row.model, row.effort]);
  assert.deepEqual(pairs(simple), [['quick', 'gpt-6-luna', 'low']]);
  assert.deepEqual(pairs(multiple), [['quick', 'gpt-6.1-terra', 'medium']]);
  assert.deepEqual(pairs(standard), [
    ['architect', 'gpt-6.1-terra', 'medium'], ['correction', 'gpt-6.2-sol', 'high'],
    ['implementation', 'gpt-6.1-terra', 'medium'], ['review', 'gpt-6.2-sol', 'high'],
    ['fix', 'gpt-6.2-sol', 'high'], ['re-review', 'gpt-6.2-sol', 'high'],
  ]);
  assert.deepEqual(standard, select(options));
  for (const [scope, tier] of [[{ highRisk: true }, 'Strict'], [{ paths: ['bin/cli.js'] }, 'Standard']]) {
    const assessment = triage({ files: 1, quick: true, local: true, knownCheck: true, highRisk: false, ...scope });
    assert.equal(assessment.recommended, tier);
    const elevated = select({ ...options, tier, assessment });
    assert.ok(elevated.rows.every(r => r.model === 'gpt-6.3-astra' && r.effort === 'high'));
  }
  assert.deepEqual(pairs(strict).slice(0, 4), [
    ['analysis-1', 'gpt-6.2-sol', 'high'], ['analysis-2', 'gpt-6.2-sol', 'high'],
    ['analysis-3', 'gpt-6.2-sol', 'high'], ['synthesis', 'gpt-6.3-astra', 'high'],
  ]);
  assert.equal(phaseRow(strict, 'Architect', 1, 3).phase, 'analysis-3');
  assert.equal(phaseRow(strict, 'Architect', 2).phase, 'synthesis');
  assert.equal(phaseRow(strict, 'Architect', 4).occurrence, 2);
  assert.equal(phaseRow(strict, 'Reviewer', 2).phase, 're-review');
  assert.throws(() => phaseRow(strict, 'Reviewer', 3));
  assert.throws(() => phaseRow(strict, 'Architect', 1, 0));
  assert.equal(phasePlanFor({ ...options, executors: { Architect: 'claude' } }, bundled), undefined);
});

test('offline catalog distinguishes absent, empty, hidden, unsupported and unpriced candidates', t => {
  const home = mkdtempSync(join(tmpdir(), 'phase-catalog-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const get = () => readCatalog({ CODEX_HOME: home });
  const write = data => writeFileSync(join(home, 'models_cache.json'), data);
  assert.deepEqual(get(), bundled);
  for (const bad of ['', 'invalid', '{}', '{"models":[]}']) {
    write(bad);
    assert.throws(() => phasePlanFor(quick(1), get()), /quick/);
  }
  const candidate = (slug, effort = 'low') => ({ slug, visibility: 'list', supported_reasoning_levels: [{ effort }] });
  write(JSON.stringify({ models: [
    { ...candidate('gpt-6-luna'), visibility: 'hide' }, { ...candidate('gpt-5.6-luna'), supported_in_api: false },
    candidate('gpt-6.1-terra', 'medium'), candidate('gpt-6-sol'), candidate('gpt-6.1-sol'), candidate('gpt-unknown'),
  ] }));
  const previous = RATES['gpt-6.1-sol'];
  const selected = phasePlanFor(quick(1), get());
  assert.equal(selected.source, 'catalog');
  assert.equal(selected.rows[0].model, 'gpt-6.1-sol');
  assert.equal(selected.rows[0].fallback, true);
  assert.equal(selected.rows[0].effort, 'low');
  assert.throws(() => phasePlanFor(options, get()), /correction/);
  try {
    delete RATES['gpt-6.1-sol'];
    assert.equal(phasePlanFor(quick(1), get()).rows[0].model, 'gpt-6-sol');
  } finally { RATES['gpt-6.1-sol'] = previous; }
  assert.equal(supportedPair('gpt-6-sol', 'ultra'), false);
  assert.equal(supportedPair('gpt-6-sol-custom', 'low'), false);
});

test('phase validation rejects extra keys, invalid choices, wrong coverage and edited forecasts', () => {
  const plan = select(options);
  assert.equal(validatePhasePlan(plan), plan);
  for (const edit of [
    copy => { copy.version++; }, copy => { copy.rows[0].secret = 'unsafe'; },
    copy => { copy.rows[0].model = 'private'; }, copy => { copy.rows[1].effort = 'low'; },
    copy => { copy.rows[1].occurrences++; }, copy => { copy.rows[0].forecastMicros++; },
    copy => { copy.rows.pop(); }, copy => { copy.rows.reverse(); }, copy => { copy.rows.push(copy.rows[0]); },
  ]) {
    const copy = structuredClone(plan);
    edit(copy);
    assert.throws(() => validatePhasePlan(copy));
  }
});

test('occurrence shares round up separately, then one cent ceiling per role', () => {
  const plan = select({ ...options, tier: 'Strict', enhanced: true });
  assert.deepEqual(plan.rows.map(r => [r.inputTokens + r.outputTokens, r.outputTokens, r.occurrences]), [
    [26, 4, 1], [26, 4, 1], [26, 4, 1], [26, 4, 1], [7, 2, 2],
    [56, 9, 1], [21, 4, 1], [14, 3, 1], [6, 1, 1],
  ]);
  for (const [index, price] of [2001, 2002, 2003, 2004, 500].entries()) plan.rows[index].forecastMicros = price;
  assert.equal(forecast(executors, 101, 1, 1, plan, true).breakdown.Architect, 0.01);
  plan.rows[4].forecastMicros = 996;
  assert.equal(forecast(executors, 101, 1, 1, plan, true).breakdown.Architect, 0.02);
});

test('projection averages fresh, cached and output separately and ignores incompatible or incomplete samples', () => {
  const plan = select(quick(1));
  const [row] = plan.rows;
  row.usdPerMillion = { input: 2, cacheRead: 1, output: 8 };
  const sample = { ...row, inputTokens: 100, outputTokens: 10, cacheReadTokens: 60, tokens: 110 };
  const history = [sample, sample, ...[{ effort: 'medium' }, { model: 'other' }, { phase: 'fix' },
    { cacheReadTokens: null }, { tokens: 100 }].map(change => ({ ...sample, ...change }))];
  const project = () => codexProjection(plan, { costMicros: 220 }, { history });
  assert.equal(project().source, 'no-cache');
  assert.equal(project().baseMicros, row.inputTokens * 2 + row.outputTokens * 8);
  history.push(sample);
  assert.deepEqual(project(), { spentMicros: 0, baseMicros: 220, retryMicros: 220, baseRisk: false, retryRisk: false,
    mixed: false, sources: { quick: 'history' }, source: 'history' });
  history.push({ ...sample, inputTokens: 102, outputTokens: 11, cacheReadTokens: 61, tokens: 113 });
  assert.equal(project().baseMicros, 231);
  delete row.usdPerMillion;
  assert.equal(project().baseMicros, null);
  assert.equal(project().retryRisk, null);
});

test('projection prices full retries once per available attempt and excludes other providers in Strict 3+1', () => {
  const automation = { maxRepairs: 10, completions: 2, checks: [] };
  for (const mixed of [false, true]) {
    const plan = select({ ...options, cycle: 1, ...(mixed && {
      tier: 'Strict', enhanced: true, executors: { ...executors, Implementer: 'claude' },
    }) });
    const history = plan.rows.flatMap(row => {
      row.usdPerMillion = { input: 2, cacheRead: 1, output: 8 };
      return Array(3).fill({ ...row, inputTokens: 60000, cacheReadTokens: 0, outputTokens: 10000, tokens: 70000 });
    });
    const value = codexProjection(plan, { costMicros: 6000000 }, { automation, history });
    assert.equal(value.mixed, mixed);
    assert.equal(value.baseMicros, mixed ? 1200000 : 800000);
    // Every retry is one call at $0.20: 6 plan corrections and 6 plan reviews, 12 fixes (Codex only) and 10 code reviews.
    assert.equal(value.retryMicros, mixed ? 5600000 : 7600000);
    assert.equal(value.baseRisk, false);
    assert.equal(value.retryRisk, !mixed);
    assert.equal(plan.repairs, 1);
    const fallback = codexProjection(plan, { costMicros: 5000000 }, { automation });
    const full = phase => {
      const row = plan.rows.find(r => r.phase === phase);
      return row ? row.inputTokens * 2 + row.outputTokens * 8 : 0;
    };
    assert.equal(fallback.retryMicros - fallback.baseMicros, PLANNING_REPAIRS * (full(mixed ? 'synthesis' : 'architect') + full('spec-review'))
      + 12 * full('implementation') + 10 * full('review'));
  }
});
