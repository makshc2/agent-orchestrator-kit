import { createHash } from 'node:crypto';
import { loadProviders } from '../scripts/factory-providers.mjs';
import { verification, actions } from './fixtures/factory-cycle.js';
import { clearHold } from '../scripts/factory-status.mjs';
import test from 'node:test';
import { statusReply } from './fixtures/factory-auth.js';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { continuePrompt, promptStep } from '../scripts/factory-prompt.mjs';
import { forecast, quoteAnalysis } from '../scripts/factory-prompt-plan.mjs';
import { expectedTimeMs, expectedTokens } from '../scripts/factory-targets.mjs';
import { statusReport } from '../scripts/factory-status.mjs';
import { codexCostMicros, codexPricingFor, RATES } from '../bin/openai-cost-estimate.js';
import { ANALYSIS_LIMIT } from '../scripts/factory-analysis-reply.mjs';

const cli = fileURLToPath(new URL('../bin/agent-orchestrator.js', import.meta.url));
const request = (description, answers = {}, name = 'demo') => ({ name, description, answers: { mode: 'auto', ...answers } });
const decide = (step, answer) => ({ ...step.request, analysisDecision: { offerDigest: step.offer.offerDigest, answer } });
const approve = plan => ({ ...plan.request, confirm: plan.confirmation });
const read = path => JSON.parse(readFileSync(path, 'utf8'));

function installCodex(p, usage, reportedModel) {
  writeFileSync(join(p.bin, 'codex'), '#!' + process.execPath + '\n' + `
    ${statusReply.codex}
    const fs = require('node:fs');
    const flag = name => process.argv[process.argv.indexOf(name) + 1];
    const req = JSON.parse(fs.readFileSync(0, 'utf8').split('\\n').pop());
    ${actions}
    const { kind, slot, proposals, role, remaining } = req;
    const session = kind === 'analysis' ? 'analysis-' + slot : spec ? 'SpecReviewer' : role;
    if (kind === 'analysis' && (role || proposals || flag('--sandbox') !== 'read-only')) process.exit(2);
    if (proposals && (proposals.join() !== 'proposal-1,proposal-2,proposal-3' || flag('--sandbox') !== 'workspace-write')) process.exit(3);
    fs.appendFileSync('calls', JSON.stringify([session, remaining.costMicros, flag('--model'), flag('-c')]) + '\\n');
    const answer = { summary: slot ? 'proposal-' + slot : summary, ...(role === 'Reviewer' && { verdict: 'APPROVE' }) };
    fs.writeFileSync(flag('--output-last-message'), JSON.stringify(answer));
    console.log(JSON.stringify({ type: 'thread.started', thread_id: session }));
    console.log(JSON.stringify({ type: 'turn.completed', model: ${JSON.stringify(reportedModel)}, usage: ${JSON.stringify(usage)} }));
  `, { mode: 0o700 });
}

function setSession(p, ...models) {
  const dir = join(p.codexHome, 'sessions/2026/12/15');
  mkdirSync(dir, { recursive: true });
  const id = process.env.CODEX_THREAD_ID;
  const rows = [{ type: 'session_meta', payload: { id, cwd: p.cwd } },
    ...models.map(model => ({ type: 'turn_context', payload: { model, private: 'PRIVATE' } }))];
  writeFileSync(join(dir, 'rollout-demo-' + id + '.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
}

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'factory prompt '));
  const bin = join(cwd, 'bin');
  const config = join(cwd, 'config');
  const store = join(cwd, '.agents/factory');
  const calls = join(cwd, 'calls');
  const verifier = join(cwd, '.agents/orchestrator.yaml');
  const prices = join(cwd, 'prices');
  const codexHome = join(cwd, 'codex-home');
  const old = Object.fromEntries(['PATH', 'XDG_CONFIG_HOME', 'CODEX_HOME', 'CODEX_THREAD_ID'].map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(cwd, { recursive: true, force: true });
  });
  mkdirSync(bin);
  mkdirSync(join(cwd, '.agents'));
  writeFileSync(verifier, 'verifier:\n  test_command: npm test\n');
  execFileSync('git', ['init', '-q'], { cwd });
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'));
  process.env.PATH = bin;
  process.env.XDG_CONFIG_HOME = config;
  process.env.CODEX_HOME = codexHome;
  process.env.CODEX_THREAD_ID = 'fixture-thread';
  mkdirSync(codexHome);
  writeFileSync(join(codexHome, 'config.toml'), 'model = "gpt-6.2-sol"\n');
  const fake = '#!' + process.execPath + '\n' + [
    statusReply.claude,
    "const fs = require('node:fs');",
    "const req = JSON.parse(fs.readFileSync(0, 'utf8').trim().split('\\n').pop());",
    actions,
    "const session = req.kind === 'analysis' ? 'analysis-' + req.slot : spec ? 'SpecReviewer' : req.role;",
    "fs.appendFileSync('calls', JSON.stringify([session, req.remaining.costMicros])+'\\n');",
    "const price = req.kind === 'analysis' ? 0.02 : JSON.parse(fs.readFileSync('prices'))[req.role];",
    "const own = req.slot && fs.existsSync('analysis-text') && fs.readFileSync('analysis-text', 'utf8');",
    "if (req.slot === 1 && fs.existsSync('pause-analysis')) { fs.mkdirSync('.agents/factory/holds', {recursive:true});",
    "  fs.writeFileSync('.agents/factory/holds/demo.json', '{\"kind\":\"pause\",\"at\":1}'); }",
    "if (req.proposals) fs.writeFileSync('proposals', JSON.stringify(req.proposals));",
    "const answer = {summary: own || summary, ...(req.role === 'Reviewer' && {verdict:'APPROVE'})};",
    "console.log(JSON.stringify({type:'result', is_error:false, session_id:session, usage:{total_tokens:12},",
    "total_cost_usd:price, result:JSON.stringify(answer)}));",
  ].join('\n');
  writeFileSync(join(bin, 'claude'), fake, { mode: 0o700 });
  writeFileSync(prices, JSON.stringify({ Quick: 0.22, Architect: 0.84, Implementer: 0.42, Reviewer: 0.21 }));
  const options = {
    cwd, prepareStore: () => writeFileSync(join(cwd, '.gitignore'), '.agents/factory/\ncalls\n'),
    ...verification(cwd),
  };
  const step = input => promptStep(input, options);
  function run(args, input, code = 0) {
    const child = spawnSync(process.execPath, [cli, 'factory', ...args], { cwd, input, encoding: 'utf8', timeout: 10000 });
    assert.equal(child.status, code, child.stderr + child.stdout);
    return child.stdout.trim();
  }
  return { cwd, bin, prices, verifier, store, step, run, options, codexHome,
    log: () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse) : [] };
}

test('Codex pricing accepts only supported IDs, keeps the original rate snapshot and rounds once per call', () => {
  for (const model of Object.keys(RATES)) assert.ok(codexPricingFor({ model }), model);
  const usage = { tokens: 10, inputTokens: 8, cacheReadTokens: 5, outputTokens: 2 };
  const sol = codexPricingFor({ model: 'gpt-6-sol' });
  assert.equal(codexCostMicros(usage, sol), 27);
  const newer = codexPricingFor({ model: 'gpt-6.2-sol' });
  assert.equal(codexCostMicros({ ...usage, cacheReadTokens: 4 }, newer), 29);
  const stored = codexPricingFor({ ...newer, usdPerMillion: sol.usdPerMillion });
  assert.equal(codexCostMicros({ tokens: 10, inputTokens: 10, cacheReadTokens: 10, outputTokens: 0 }, stored), 2);
  const snapshot = codexPricingFor({ model: 'gpt-5.3-codex-2026-02-05' });
  assert.equal(snapshot.model, 'gpt-5.3-codex-2026-02-05');
  assert.equal(codexCostMicros({ tokens: 40, inputTokens: 40, cacheReadTokens: 40, outputTokens: 0 }, snapshot), 7);
  assert.equal(codexCostMicros({ ...usage, inputTokens: 4 }, sol), null);
  assert.equal(codexCostMicros({ ...usage, cacheReadTokens: 10 }, sol), null);
  assert.equal(codexCostMicros({ tokens: Number.MAX_SAFE_INTEGER, inputTokens: 0, outputTokens: Number.MAX_SAFE_INTEGER }, sol), null);
  for (const model of ['gpt-6.2-sol-custom', 'gpt-5-future', 'constructor', '__proto__']) {
    assert.equal(codexPricingFor({ model }), null);
  }
});

test('Strict quotes account for replacing the base Architect with a distinct synthesis and separately metered slots', () => {
  const executors = { Architect: 'codex', Implementer: 'cursor', Reviewer: 'claude' };
  const row = forecastMicros => ({ role: 'Architect', forecastMicros, occurrences: 1, inputTokens: 100, outputTokens: 20 });
  const ordinary = { rows: [row(1000000)] };
  const enhancedPlan = { rows: [row(200000), row(300000), row(400000), row(1500000)] };
  const baseline = forecast(executors, 480, 0, 1, ordinary);
  const combined = forecast(executors, 480, 0, 1, enhancedPlan, true);
  const context = {
    name: 'demo', ticket: { description: 'Migration', tier: 'Strict' }, assessment: { recommended: 'Strict' },
    settings: { ceilingUsd: 7, executors }, baseline, combined, ordinary, enhancedPlan,
  };
  const { offer } = quoteAnalysis(context);
  assert.deepEqual([baseline.breakdown.Architect, combined.breakdown.Architect, offer.extraUsd], [1, 2.4, 1.4]);
  assert.deepEqual(offer.codexTokens.extra, { input: 300, output: 60 });
  assert.deepEqual(combined.codexTokens, { input: 400, output: 80 });
  assert.deepEqual(baseline.codexTokens, { input: 100, output: 20 });
  const unsafe = quoteAnalysis({ ...context, settings: { executors: { Architect: 'grok' } } });
  assert.match(unsafe.reason, /read-only mode.*ordinary Strict/);
  assert.equal(unsafe.offer, undefined);
  const unpriced = quoteAnalysis({ ...context, combined: null });
  assert.match(unpriced.reason, /price extra calls.*ordinary Strict/);
  assert.equal(unpriced.offer, undefined);
});

test('chat asks one question, edits invalidate consent, over-budget and cancellation have no side effects', t => {
  const p = project(t);
  const first = p.step({ description: 'Додай пошук' });
  assert.equal(first.field, 'mode');
  const plan = p.step({ ...first.request, answers: { mode: 'auto' } });
  assert.equal(plan.preview.ceilingUsd, 10);
  assert.equal(plan.preview.tier, 'Standard');
  const changed = p.step({ ...approve(plan), answers: { mode: 'auto', ceilingUsd: 20 } });
  assert.equal(changed.phase, 'preview');
  assert.notEqual(changed.confirmation, plan.confirmation);
  const quote = p.step({ ...approve(plan), description: 'Міграція даних', answers: { mode: 'auto', files: 100 } });
  assert.equal(quote.phase, 'analysis-decision');
  const broad = p.step(decide(quote, 'no'));
  assert.equal(broad.phase, 'over-budget');
  assert.equal(broad.preview.tier, 'Strict');
  assert.ok(broad.preview.overUsd > 0);
  assert.equal(broad.confirmation, undefined);
  assert.match(broad.message, /100.*\n.*ризик/);
  assert.equal(p.step({ ...approve(plan), description: 'Виправ одрук у README.md' }).preview.tier, 'Quick');
  const response = p.run(['prompt', 'Виправ одрук'], 'auto\nusd\n0,01\ncancel\n');
  assert.match(response, /перевищує.*\n.*Скасовано/s);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store) && !existsSync(join(p.cwd, '.gitignore')));
});

test('guided answers narrow later choices and cannot lower the risk floor', t => {
  const p = project(t);
  writeFileSync(join(p.bin, 'cursor-agent'), '#!' + process.execPath + '\n' + statusReply['cursor-agent'], { mode: 0o700 });
  let step = p.step(request('Зміна тексту', { mode: 'guided' }));
  for (const [field, value] of Object.entries({
    files: 2, risk: 'high', Architect: 'claude', Implementer: 'cursor', Reviewer: 'claude', repairs: 3, verify: 1, ceilingUsd: '17,50',
  })) {
    assert.equal(step.field, field);
    step = p.step({ ...step.request, answers: { ...step.request.answers, [field]: value } });
  }
  assert.equal(step.phase, 'analysis-decision');
  assert.equal(step.offer.ceilingUsd, 17.5);
  step = p.step(decide(step, 'no'));
  assert.equal(step.preview.tier, 'Strict');
  assert.equal(step.preview.ceilingUsd, 17.5);
  assert.equal(step.preview.executors.Implementer, 'cursor');
  assert.equal(step.preview.verify, 1);
  assert.equal(step.preview.repairs, 3);
  assert.throws(() => p.step(request('Міграція БД', { tier: 'Quick' })));
  assert.throws(() => p.step(request('Перевір scripts/test.js', { tier: 'Quick' })));
  rmSync(p.verifier);
  assert.equal(p.step(request('Fix typo in README.md')).preview.tier, 'Standard');
  assert.deepEqual(p.log(), []);
});

test('a request without a name gets one from the description and today\'s date, kept on later steps', t => {
  const p = project(t);
  const today = new Date();
  const stamp = [today.getDate(), today.getMonth() + 1].map(n => String(n).padStart(2, '0')).join('-') + '-' + today.getFullYear();
  const first = p.step({ description: 'Add Kerberos auth' });
  assert.equal(first.request.name, 'kerberos-auth-' + stamp);
  assert.equal(p.step(first.request).request.name, first.request.name);
});

test('JSON quotes each eligible task, ignores generic approval and requires a closed, explicit decision', t => {
  const p = project(t);
  const json = value => JSON.parse(p.run(['prompt', '--json'], JSON.stringify(value)));
  const task = request('Міграція даних. Так, yes, запускай 3+1');
  const step = json({ ...task, confirm: 'yes' });
  assert.equal(step.phase, 'analysis-decision');
  assert.deepEqual(step.request, { ...task, language: 'uk' });
  assert.equal(step.suggested, undefined);
  assert.equal(step.confirmation, undefined);
  const { offer } = step;
  assert.match(offer.offerDigest, /^[a-f0-9]{64}$/);
  assert.equal(offer.name, task.name);
  assert.equal(offer.description, task.description);
  assert.deepEqual(offer.scope, { files: 4, highRisk: true, risks: ['migration'] });
  assert.match(step.message, /Високий ризик \(міграція\) вимагає Strict/);
  assert.deepEqual([offer.baselineUsd, offer.extraUsd, offer.combinedUsd, offer.ceilingUsd], [1.57, 0.65, 2.22, 10]);
  assert.deepEqual(offer.rates.claude, { input: 3, output: 15 });
  assert.match(step.message, /demo.*Міграція.*\$1\.57.*\$0\.65.*\$2\.22.*\$10\.00.*поглиблене планування.*так\/ні/s);
  const approved = json(decide(step, 'yes'));
  assert.equal(approved.phase, 'preview');
  assert.deepEqual(approved.request, decide(step, 'yes'));
  assert.equal(approved.preview.initialUsd, 2.22);
  assert.notEqual(approved.confirmation, offer.offerDigest);
  for (const analysisDecision of [undefined, '', '  ', { offerDigest: offer.offerDigest, answer: ' ' }]) {
    assert.deepEqual(p.step({ ...approve(approved), analysisDecision }), step);
  }
  for (const analysisDecision of ['yes', {}, { answer: 'yes' }, { offerDigest: 12, answer: 'yes' },
    { offerDigest: offer.offerDigest, answer: 'так' }, { ...approved.request.analysisDecision, extra: true }]) {
    assert.throws(() => p.step({ ...task, analysisDecision }), /offerDigest/);
  }
  assert.throws(() => p.step(request(task.description, { analysisDecision: approved.request.analysisDecision })));
  const no = p.step({ ...decide(step, 'no'), confirm: approved.confirmation });
  assert.equal(no.phase, 'preview');
  assert.equal(no.request.analysisDecision.answer, 'no');
  assert.equal(no.preview.initialUsd, 1.57);
  assert.notEqual(no.confirmation, approved.confirmation);
  assert.equal(p.step({ ...decide(step, 'yes'), confirm: no.confirmation }).phase, 'preview');
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('Quick, Standard and manual Strict upgrades skip analysis and reject forced opt-ins', t => {
  const p = project(t);
  const { analysisDecision } = decide(p.step(request('Migration')), 'yes');
  for (const task of [request('Fix typo'), request('Add search'), request('Fix typo', { tier: 'Strict' }),
    request('Add search', { tier: 'Strict' })]) {
    const plan = p.step(task);
    assert.equal(plan.phase, 'preview');
    assert.equal(plan.offer, undefined);
    assert.throws(() => p.step({ ...approve(plan), analysisDecision }), /In-depth planning is unavailable/);
  }
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('wide sensitive scope shows all matching paths before consent and can be narrowed from the quote', t => {
  const p = project(t);
  const paths = ['app', 'docs', 'profiles', 'scripts', 'templates', 'web'].map(dir => {
    mkdirSync(join(p.cwd, dir));
    const path = dir + '/README.md';
    writeFileSync(join(p.cwd, path), '');
    return path;
  });
  execFileSync('git', ['add', ...paths], { cwd: p.cwd });
  const description = 'Виправ одрук у README.md';
  const step = p.step(request(description));
  assert.equal(step.phase, 'analysis-decision');
  assert.equal(step.offer.scope.files, 6);
  assert.deepEqual(step.offer.scope.paths, paths);
  assert.match(step.offer.reasons.join(' '), /Широка зміна.*чутливі шляхи.*Strict/);
  const result = p.run(['prompt', description], 'auto\nscope\nВиправ одрук у app/README.md\ncancel\n');
  assert.match(result, /файлів — 6.*scripts\/README\.md.*чутливі шляхи.*Використати поглиблене планування.*Уточніть опис.*Quick.*Скасовано/s);
  assert.equal(result.match(/Використати поглиблене планування/g).length, 1);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('when only the extra forecast overflows, keep the priced ordinary Strict preview and provider', t => {
  const p = project(t);
  installCodex(p, {});
  const task = request('Migration', { Architect: 'codex', ceilingUsd: 8e9 });
  const stale = approve(p.step(decide(p.step(task), 'yes')));
  const rates = RATES['gpt-6.2-sol'];
  try {
    RATES['gpt-6.2-sol'] = { input: 1e11, cacheRead: 1e11, output: 1e11 };
    const plan = p.step(stale);
    assert.equal(plan.request.analysisDecision, undefined);
    assert.notEqual(plan.confirmation, stale.confirm);
    assert.equal(p.step({ ...stale, confirm: plan.confirmation }).phase, 'preview');
    assert.equal(plan.phase, 'preview');
    assert.equal(plan.offer, undefined);
    assert.match(plan.message, /In-depth planning is unavailable.*price extra calls.*ordinary Strict/);
    assert.equal(plan.preview.executors.Architect, 'codex');
    assert.equal(plan.preview.forecast.breakdown.Architect, 0.87);
    assert.equal(plan.preview.forecast.tokens, 180000);
    assert.deepEqual(p.log(), []);
  } finally { RATES['gpt-6.2-sol'] = rates; }
});

test('mixed Codex quotes add the planning forecast once and only for a Codex Architect', t => {
  const p = project(t);
  installCodex(p, {});
  const step = p.step(request('Migration', { Architect: 'codex' }));
  const { offer } = step;
  assert.equal(offer.basis, 'mixed-rates');
  assert.deepEqual(offer.phasePlans.ordinary.rows.map(r => r.phase), ['architect', 'correction']);
  assert.deepEqual(offer.phasePlans.enhanced.rows.map(r => r.phase),
    ['analysis-1', 'analysis-2', 'analysis-3', 'synthesis', 'correction']);
  assert.deepEqual(offer.codexTokens, {
    baseline: { input: 57374, output: 10126 }, extra: { input: 114750, output: 20250 },
    combined: { input: 172124, output: 30376 },
  });
  assert.match(step.message, /gpt-6\.3-astra.*gpt-6\.2-sol.*\$2.*\$0\.1.*\$10.*114750.*20250.*172124.*30376/s);
  const ordinary = p.step(decide(step, 'no')).preview;
  assert.deepEqual(ordinary.forecast.breakdown, { Architect: 0.87, Implementer: 0.72, Reviewer: 0.52 });
  assert.equal(ordinary.forecast.usd, 2.11);
  assert.equal(ordinary.forecast.tokens, 180000);
  assert.deepEqual(ordinary.forecast.codexTokens, offer.codexTokens.baseline);
  const selected = p.step(decide(step, 'yes'));
  const enhanced = selected.preview;
  assert.deepEqual(enhanced.forecast.breakdown, { ...ordinary.forecast.breakdown, Architect: 1.3 });
  assert.equal(enhanced.forecast.usd, 2.54);
  assert.equal(enhanced.forecast.tokens, 315000);
  assert.deepEqual(enhanced.forecast.codexTokens, offer.codexTokens.combined);
  assert.deepEqual(p.step(selected.request), selected);
  const other = p.step(request('Migration', { Reviewer: 'codex' }));
  assert.deepEqual(other.offer.codexTokens.extra, { input: 0, output: 0 });
  assert.deepEqual(other.offer.codexTokens.combined, other.offer.codexTokens.baseline);
  assert.deepEqual(p.log(), []);
});

test('two approvals launch three priced Codex analyses and synthesis, then independent Claude roles after review', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 10000, cached_input_tokens: 8000, output_tokens: 1000 });
  const strict = name => p.step(request('Migration', { Architect: 'codex' }, name));
  const ordinary = p.step(decide(strict('ordinary'), 'no'));
  const single = p.step(approve(ordinary));
  assert.equal(single.phase, 'held');
  assert.equal(single.usd.codexEstimatedUsd, 0.0592);
  assert.deepEqual(p.log().map(row => row[0]), ['Architect']);
  const step = strict('demo');
  const plan = p.step(decide(step, 'yes'));
  assert.equal(plan.phase, 'preview');
  assert.equal(p.log().length, 1);
  assert.ok(!existsSync(join(p.store, 'workflows/demo.json')));
  const first = p.step(approve(plan));
  assert.equal(first.phase, 'held', JSON.stringify(first));
  assert.deepEqual(p.log().slice(1, 4).map(row => row[0]).sort(), ['analysis-1', 'analysis-2', 'analysis-3']);
  assert.equal(p.log()[4][0], 'Architect');
  assert.deepEqual(p.log().map(row => row[2]), ['gpt-6.3-astra', ...Array(3).fill('gpt-6.2-sol'), 'gpt-6.3-astra']);
  assert.ok(p.log().every(row => row[3] === 'model_reasoning_effort="high"'));
  assert.deepEqual(first.codexEstimate.byModel, {
    'gpt-6.2-sol': { calls: 3, tokens: 33000, estimatedMicros: 44400 },
    'gpt-6.3-astra': { calls: 1, tokens: 11000, estimatedMicros: 59200 },
  });
  assert.deepEqual(first.analysis.slots.map(row => row.costMicros), [14800, 14800, 14800]);
  assert.equal(first.analysis.synthesis.costMicros, 59200);
  assert.deepEqual(first.usage, { tokens: 44000, costMicros: 103600 });
  assert.equal(first.usd.spentUsd, 0.1036);
  assert.equal(first.usd.codexEstimatedUsd, 0.1036);
  const limits = read(join(p.store, 'prompts/demo/limits.json'));
  assert.deepEqual(limits, { repairs: 2, costMicros: 10000000, initialCostMicros: 2540000 });
  const { binaryDigest, ...confirmed } = read(join(p.store, 'workflows/demo.json')).prompt;
  assert.match(binaryDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(confirmed, { cycle: 1, automation: plan.preview.automation, limits, phasePlan: plan.preview.phasePlan, analysisDecision: plan.request.analysisDecision });
  const ticket = name => read(join(p.store, 'prompts', name, 'ticket.json'));
  assert.deepEqual(ticket('demo').taskBudget, ticket('ordinary').taskBudget);
  assert.deepEqual(statusReport(p.cwd, 'demo').taskBudget.usd, first.usd);
  assert.equal(continuePrompt('demo', p.options).phase, 'held');
  const again = p.step(approve(plan));
  assert.equal(again.phase, 'project-blocked');
  assert.equal(again.reason, 'NAME_TAKEN');
  assert.equal(p.log().length, 5);
  clearHold(p.cwd, 'demo');
  const done = continuePrompt('demo', p.options);
  assert.equal(done.phase, 'human-pr');
  assert.equal(done.usd.spentUsd, 0.9436);
  assert.equal(done.usd.codexEstimatedUsd, 0.1036);
  assert.deepEqual(p.log().slice(5).map(row => row[0]), ['SpecReviewer', 'Implementer', 'Reviewer']);
  assert.deepEqual(statusReport(p.cwd, 'demo').taskBudget.usd, done.usd);
});

test('scope, workspace, route, model, price, binary, verifier and limits bind both approvals', t => {
  const p = project(t);
  installCodex(p, {});
  const step = p.step(request('Migration', { Architect: 'codex', ceilingUsd: 10 }));
  const approved = approve(p.step(decide(step, 'yes')));
  const { answers } = approved;
  const stale = (input, options = p.options) => {
    const next = promptStep(input, options);
    assert.equal(next.phase, 'analysis-decision');
    assert.notEqual(next.offer.offerDigest, step.offer.offerDigest);
    assert.equal(next.confirmation, undefined);
    assert.equal(next.request.analysisDecision, undefined);
    assert.equal(next.request.confirm, undefined);
  };
  for (const patch of [{ name: 'other' }, { description: 'Migration to v2' },
    ...[{ files: 8 }, { repairs: 0 }, { verify: 1 }, { ceilingUsd: 15 }, { Architect: 'claude' },
      { Reviewer: 'codex' }].map(change => ({ answers: { ...answers, ...change } }))]) {
    stale({ ...approved, ...patch });
  }
  const equivalent = p.step({ ...step.request, answers: { ceilingUsd: '10,00', Architect: 'codex', mode: 'auto' } });
  assert.equal(equivalent.offer.offerDigest, step.offer.offerDigest);
  const second = join(p.cwd, 'other');
  mkdirSync(join(second, '.agents'), { recursive: true });
  writeFileSync(join(second, '.agents/orchestrator.yaml'), readFileSync(p.verifier));
  stale(approved, { ...p.options, cwd: second });
  const rates = RATES['gpt-6.2-sol'];
  const originalCacheRate = rates.cacheRead;
  try {
    rates.cacheRead = 0.2;
    stale(approved);
  } finally { rates.cacheRead = originalCacheRate; }
  setSession(p, 'gpt-6.3-astra');
  stale(approved);
  rmSync(join(p.codexHome, 'sessions'), { recursive: true });
  writeFileSync(p.verifier, 'verifier:\n  test_command: node --test\n');
  stale(approved);
  writeFileSync(p.verifier, 'verifier:\n  test_command: npm test\n');
  installCodex(p, { input_tokens: 3 });
  stale(approved);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('an over-budget 3+1 estimate can be declined at the same cap and only the ordinary approval launches', t => {
  const p = project(t);
  const step = p.step(request('Migration', { ceilingUsd: 1.8 }));
  const over = p.step(decide(step, 'yes'));
  assert.equal(over.phase, 'over-budget');
  assert.equal(over.preview.overUsd, 0.42);
  assert.equal(over.preview.initialUsd, 1.8);
  assert.equal(over.confirmation, undefined);
  assert.equal(p.step({ ...over.request, confirm: step.offer.offerDigest }).phase, 'over-budget');
  const ordinary = p.step(decide(step, 'no'));
  assert.equal(ordinary.preview.ceilingUsd, 1.8);
  assert.equal(ordinary.preview.overUsd, 0);
  assert.equal(ordinary.preview.initialUsd, 1.57);
  assert.deepEqual(p.log(), []);
  assert.equal(p.step(approve(ordinary)).phase, 'held');
  assert.deepEqual(p.log().map(row => row[0]), ['Architect']);
  const saved = read(join(p.store, 'workflows/demo.json'));
  assert.deepEqual(saved.prompt.limits, {
    repairs: 2, costMicros: 1800000, initialCostMicros: 1570000,
  });
  // The status target is the expected total of the whole run; the USD forecast keeps its smaller reference pass.
  assert.equal(saved.taskBudget.calculation.limits.tokens, expectedTokens('Strict', 4));
  assert.equal(saved.taskBudget.calculation.limits.timeMs, expectedTimeMs('Strict', 4));
  assert.ok(saved.taskBudget.calculation.limits.tokens > 4 * ordinary.preview.forecast.tokens);
  assert.equal(ordinary.preview.forecast.tokens, 180000);
});

test('interactive auto and guided quote without defaults, repeat blanks, cancel on EOF, reset edits and allow decline', t => {
  const p = project(t);
  const run = lines => p.run(['prompt', 'Міграція даних'], lines.join('\n') + '\n');
  const repeated = run(['auto', '', '1']);
  assert.equal(repeated.match(/Використати поглиблене планування/g).length, 3);
  assert.match(repeated, /Міграція даних.*\$1\.57.*\$0\.65.*\$2\.22.*\$10\.00.*Скасовано/s);
  assert.doesNotMatch(repeated, /Запустити|\[так\]|\[ні\]/);
  assert.match(run(['auto', 'скасувати']), /Скасовано/);
  assert.match(run(['auto', 'yes']), /Обрано поглиблене планування.*Запустити.*Скасовано/s);
  const guided = run(['guided', '', '', '', '1.80', 'так', 'ні', 'cancel']);
  assert.match(guided, /Скільки файлів.*\$1\.80.*Використати поглиблене планування.*перевищує.*\$0\.42.*Звичайний Strict.*Запустити.*Скасовано/s);
  const changed = run(['auto', 'yes', 'usd', '10', 'no', 'scope', 'Migration', 'yes', 'edit', '', '', '', '', 'cancel']);
  assert.equal(changed.match(/Використати поглиблене планування/g).length, 4);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

// The limit is checked when the reply arrives, when the checkpoint is saved and when the synthesis prompt is built.
// If one of them is stricter, the run stops after the three analyses are already paid for.
test('long analyses reach synthesis whole, survive a pause before it, and only the excess is cut', t => {
  const p = project(t);
  const long = 'Рішення. ' + 'ж'.repeat(ANALYSIS_LIMIT - 60) + ' РИЗИКИ: втрата входу. ТЕСТИ: повторний вхід.';
  assert.ok(long.length > 4096 && long.length <= ANALYSIS_LIMIT);
  const launch = text => {
    writeFileSync(join(p.cwd, 'analysis-text'), text);
    const step = p.step(request('Migration'));
    return p.step(approve(p.step(decide(step, 'yes'))));
  };
  const proposals = () => read(join(p.cwd, 'proposals'));
  const checkpoint = () => read(join(p.store, 'agents/demo.json'));
  const restart = () => {
    for (const path of [p.store, join(p.cwd, 'openspec'), join(p.cwd, 'calls'), join(p.cwd, 'proposals')]) rmSync(path, { recursive: true, force: true });
  };

  assert.equal(launch(long).phase, 'held');
  assert.deepEqual(proposals(), [long, long, long]);
  clearHold(p.cwd, 'demo');
  assert.equal(continuePrompt('demo', p.options).phase, 'human-pr');

  restart();
  assert.equal(launch(long + long).phase, 'held');
  assert.deepEqual(proposals().map(text => [text.length, text.endsWith('\n[truncated]')]), Array(3).fill([ANALYSIS_LIMIT, true]));

  // A pause after the analyses keeps their full text in the checkpoint. The synthesis then starts from it.
  restart();
  writeFileSync(join(p.cwd, 'pause-analysis'), '');
  assert.equal(launch(long).phase, 'planning-blocked');
  assert.deepEqual(checkpoint().synthesisCheckpoint, [long, long, long]);
  assert.ok(!existsSync(join(p.cwd, 'proposals')));
  clearHold(p.cwd, 'demo');
  const preview = continuePrompt('demo', { ...p.options, resumeSynthesis: {} });
  assert.equal(preview.phase, 'synthesis-preview', JSON.stringify(preview));
  assert.equal(p.log().length, 3);
  const resumed = continuePrompt('demo', { ...p.options, resumeSynthesis: { confirm: preview.confirmation } });
  assert.equal(resumed.phase, 'held', JSON.stringify(resumed));
  assert.deepEqual(proposals(), [long, long, long]);
  assert.deepEqual(p.log().slice(3).map(row => row[0]), ['Architect']);
  assert.equal(checkpoint().synthesisCheckpoint, undefined);
});

test('interactive 3+1 needs two explicit approvals and stops after synthesis with an unknown price', t => {
  const p = project(t);
  writeFileSync(p.prices, '{}');
  const result = p.run(['prompt', 'Migration'], 'auto\nтак\nyes\n', 1);
  assert.match(result, /Use in-depth planning for this task\?.*In-depth planning selected.*Start.*Call cost unknown/s);
  const calls = p.log().map(row => row[0]);
  assert.deepEqual(calls.slice(0, 3).sort(), ['analysis-1', 'analysis-2', 'analysis-3']);
  assert.deepEqual(calls.slice(3), ['Architect']);
});

test('CLI saves one user default and isolates a single Quick override, never replays confirmation', t => {
  const p = project(t);
  assert.equal(p.run(['ceiling']), '$10.00');
  assert.equal(p.run(['ceiling', '19.50']), '$19.50');
  for (const bad of ['0', '2.345', 'NaN', '1e2', '9007199255']) p.run(['ceiling', bad], undefined, 1);
  const json = (value, code) => JSON.parse(p.run(['prompt', '--json'], JSON.stringify(value), code));
  const plan = json(request('Fix README.md', { ceilingUsd: 1 }));
  assert.equal(plan.preview.ceilingUsd, 1);
  assert.equal(json(request('Other task')).preview.ceilingUsd, 19.5);
  const result = json(approve(plan));
  assert.equal(result.phase, 'quick');
  assert.equal(result.usd.spentUsd, 0.22);
  assert.equal(result.usd.ceilingUsd, 1);
  assert.equal(p.run(['ceiling']), '$19.50');
  p.run(['prompt', '--json'], JSON.stringify(approve(plan)), 1);
  assert.equal(p.log().length, 1);
  assert.equal(statSync(join(p.store, 'prompts/demo/ticket.json')).mode & 0o777, 0o600);
  assert.equal(read(join(p.store, 'workflows/demo.json')).tier, 'Quick');
  const status = JSON.parse(p.run(['status', 'demo', '--json']));
  assert.equal(status.quickCall.usd.spentUsd, 0.22);
  assert.doesNotMatch(status.operator.operatorAction, /opsx:quick/);
});

test('confirmation dispatches, pauses for review, grows the allocation and sums every role once', t => {
  const p = project(t);
  const plan = p.step(request('Додай пошук', { ceilingUsd: 2 }));
  const output = p.step(approve(plan));
  assert.equal(output.phase, 'held', JSON.stringify(output));
  assert.match(output.operator.operatorAction, /resume demo/);
  assert.equal(output.usd.spentUsd, 0.84);
  assert.ok(output.usd.allocatedUsd > output.usd.initialUsd);
  assert.equal(continuePrompt('demo', p.options).phase, 'held');
  assert.equal(p.log().length, 1);
  clearHold(p.cwd, 'demo');
  const done = continuePrompt('demo', p.options);
  assert.equal(done.phase, 'human-pr', JSON.stringify(done));
  assert.equal(done.usd.spentUsd, 1.68);
  assert.equal(done.usd.remainingUsd, 0.32);
  assert.deepEqual(p.log().map(([role]) => role), ['Architect', 'SpecReviewer', 'Implementer', 'Reviewer']);
  assert.deepEqual(statusReport(p.cwd, 'demo').taskBudget.usd, done.usd);
  assert.equal(continuePrompt('demo', p.options).phase, 'human-pr');
  assert.equal(p.log().length, 4);
});

test('unknown cost and overspend stop before another role, with no replay', t => {
  const p = project(t);
  for (const [name, price] of [['unknown', null], ['over', 14], ['exact', 10]]) {
    writeFileSync(p.prices, JSON.stringify({ Architect: price }));
    const result = p.step(approve(p.step(request('Додай пошук', {}, name))));
    assert.equal(result.phase, 'budget', JSON.stringify(result));
    assert.equal(result.usd.spentUsd, price);
    assert.equal(continuePrompt(name, p.options).phase, 'budget');
  }
  assert.equal(p.log().length, 3);
});

function catalog(p, ...slugs) {
  writeFileSync(join(p.codexHome, 'models_cache.json'), JSON.stringify({ models: slugs.map(slug => ({
    slug, visibility: 'list', supported_reasoning_levels: ['low', 'medium', 'high'].map(effort => ({ effort })),
  })) }));
}

test('catalog changes require fresh consent, then phase choices and rates stay pinned across review', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 100000, cached_input_tokens: 80000, output_tokens: 10000, reasoning_output_tokens: 5000 });
  setSession(p, 'gpt-6.2-sol');
  const old = p.step(request('Додай пошук'));
  assert.equal(old.preview.phasePlan.rows[0].model, 'gpt-6.1-terra');
  setSession(p, 'gpt-6.2-sol', 'gpt-6.3-astra');
  assert.equal(p.step(old.request).confirmation, old.confirmation);
  catalog(p, 'gpt-6.3-astra');
  const plan = p.step(approve(old));
  assert.equal(plan.phase, 'preview');
  assert.notEqual(plan.confirmation, old.confirmation);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
  assert.equal(plan.preview.phasePlan.source, 'catalog');
  assert.ok(plan.preview.phasePlan.rows.every(row => row.model === 'gpt-6.3-astra' && row.fallback));
  assert.doesNotMatch(JSON.stringify(plan), /PRIVATE|fixture-thread|codex-home/);
  assert.match(plan.message, /gpt-6\.3-astra.*\$8.*\$0\.4.*\$40/);
  assert.deepEqual(Object.values(plan.preview.executors), ['codex', 'codex', 'codex']);
  assert.equal(plan.preview.forecast.basis, 'model-rates');
  assert.deepEqual(plan.preview.forecast.codexTokens, { input: 137061, output: 24189 });
  assert.match(plan.message, /вхідних.*вихідних токенів без знижки за кеш/);
  assert.ok(plan.preview.forecast.usd > old.preview.forecast.usd);
  const ceilingUsd = plan.preview.forecast.usd;
  assert.equal(p.step(request('Додай пошук', { ceilingUsd })).phase, 'preview');
  const over = p.step(request('Додай пошук', { ceilingUsd: (ceilingUsd - 0.01).toFixed(2) }));
  assert.equal(over.phase, 'over-budget');
  assert.equal(over.preview.overUsd, 0.01);
  assert.deepEqual(over.preview.phasePlan, plan.preview.phasePlan);
  const first = p.step(approve(plan));
  assert.equal(first.phase, 'held');
  assert.equal(first.usd.codexEstimatedUsd, 0.592);
  const file = join(p.store, 'agents/demo.json');
  const saved = readFileSync(file, 'utf8');
  for (const edit of [
    data => { data.phasePlan.rows[0].usdPerMillion.input = 2; },
    data => { delete data.phasePlan; }, data => { delete data.phaseCalls; },
    data => { data.phaseCalls[0].occurrence++; },
    data => { data.phaseCalls[0].cacheReadTokens--; },
    data => { data.phaseCalls.push(data.phaseCalls[0]); },
  ]) {
    const altered = JSON.parse(saved);
    edit(altered);
    writeFileSync(file, JSON.stringify(altered));
    assert.equal(continuePrompt('demo', p.options).phase, 'blocked');
    assert.equal(p.log().length, 1);
  }
  writeFileSync(file, saved);
  setSession(p, 'gpt-6.1-terra');
  catalog(p, 'gpt-6.1-terra');
  const later = p.step(request('Fix typo', {}, 'later'));
  assert.equal(later.preview.phasePlan.rows[0].model, 'gpt-6.1-terra');
  assert.equal(later.preview.forecast.usd, 0.04);
  clearHold(p.cwd, 'demo');
  const original = RATES['gpt-6.3-astra'];
  try {
    delete RATES['gpt-6.3-astra'];
    const done = continuePrompt('demo', p.options);
    assert.equal(done.phase, 'human-pr');
    assert.equal(done.usd.spentUsd, 2.368);
    assert.equal(done.usd.remainingUsd, 7.632);
    assert.equal(done.codexEstimate.estimatedMicros, 2368000);
    assert.equal(done.codexEstimate.byModel['gpt-6.3-astra'].calls, 4);
    assert.deepEqual(statusReport(p.cwd, 'demo').agents.codexEstimate, done.codexEstimate);
    assert.match(p.run(['status', 'demo', '--live']), /gpt-6\.3-astra/);
    assert.deepEqual(statusReport(p.cwd, 'demo').taskBudget.usd, done.usd);
    assert.deepEqual(continuePrompt('demo', p.options).usage, done.usage);
  } finally { RATES['gpt-6.3-astra'] = original; }
  assert.deepEqual(p.log().map(row => row[2]), Array(4).fill('gpt-6.3-astra'));
  assert.deepEqual(p.log().map(row => row[3]), ['medium', 'high', 'medium', 'high'].map(e => 'model_reasoning_effort="' + e + '"'));
  assert.equal(p.step(approve(later)).usd.spentUsd, 0.074);
  assert.equal(p.log().at(-1)[2], 'gpt-6.1-terra');
});

test('unusable catalogs block the selected phase, never switch providers or leak unknown identifiers', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 2, output_tokens: 3 });
  setSession(p, 'gpt-5-unknown');
  catalog(p, 'gpt-5-unknown');
  const unknown = p.step(request('Fix typo'));
  assert.equal(unknown.phase, 'unavailable');
  assert.match(unknown.message, /quick/);
  assert.doesNotMatch(unknown.message, /gpt-5-unknown/);
  assert.equal(unknown.confirmation, undefined);
  const explicit = p.step(request('Fix typo', { Quick: 'claude' }));
  assert.equal(explicit.preview.executors.Quick, 'claude');
  assert.equal(explicit.preview.phasePlan, undefined);
  process.env.CODEX_THREAD_ID = 'different';
  rmSync(join(p.codexHome, 'config.toml'));
  rmSync(join(p.codexHome, 'models_cache.json'));
  const missing = p.step(request('Fix typo', { Quick: 'codex' }));
  assert.equal(missing.preview.phasePlan.source, 'bundled');
  assert.match(missing.message, /access unverified/);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('Quick rounds sub-microdollar Codex estimates up and never treats missing usage as free', t => {
  const p = project(t);
  rmSync(join(p.bin, 'claude'));
  catalog(p, 'gpt-6.2-sol');
  for (const [name, usage, expected] of [
    ['tiny', { input_tokens: 1, cached_input_tokens: 1, output_tokens: 0 }, 1],
    ['uncached', { input_tokens: 2, output_tokens: 3 }, 34],
    ['missing', null, null],
    ['over', { input_tokens: 0, output_tokens: 1100000 }, 11000000],
  ]) {
    installCodex(p, usage);
    const plan = p.step(request('Fix typo', {}, name));
    assert.equal(plan.preview.phasePlan.source, 'catalog');
    const result = p.step(approve(plan));
    assert.equal(result.codexEstimate.phases[0].model, 'gpt-6.2-sol');
    assert.equal(result.phase, expected === null || expected > 10000000 ? 'budget' : 'quick');
    assert.equal(result.usage.costMicros, expected);
    assert.equal(result.codexProjection.baseMicros, expected);
    assert.equal(result.codexProjection.retryMicros, expected);
    assert.equal(result.codexProjection.baseRisk, expected === null ? null : expected > 10000000);
    assert.deepEqual(statusReport(p.cwd, name).quickCall.usd, result.usd);
  }
});

test('a Quick model conflict keeps the approved model visible with unknown cost and no replay', t => {
  const p = project(t);
  setSession(p, 'gpt-6.3-astra');
  installCodex(p, { input_tokens: 20000, output_tokens: 1000 }, 'gpt-6.2-sol');
  const result = p.step(approve(p.step(request('Fix typo'))));
  assert.equal(result.phase, 'uncertain');
  assert.equal(result.usd.spentUsd, null);
  assert.equal(result.usd.codexEstimatedUsd, null);
  assert.equal(result.codexProjection.spentMicros, null);
  assert.equal(result.codexEstimate.phases[0].model, 'gpt-6-luna');
  assert.deepEqual(statusReport(p.cwd, 'demo').quickCall.codexEstimate, result.codexEstimate);
  assert.doesNotMatch(JSON.parse(p.run(['resume', 'demo'])).next, /opsx:quick/);
  assert.equal(p.log().length, 1);
});

test('mixed billing keeps estimates separate and blocks the next role at the exact USD cap', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 10000, cached_input_tokens: 0, output_tokens: 30000 });
  const plan = p.step(request('Додай пошук', { Implementer: 'codex', ceilingUsd: 1.21 }));
  assert.deepEqual(plan.preview.forecast.codexTokens, { input: 58437, output: 10313 });
  assert.equal(p.step(approve(plan)).phase, 'held');
  clearHold(p.cwd, 'demo');
  const stop = continuePrompt('demo', p.options);
  assert.equal(stop.phase, 'budget');
  assert.equal(stop.usd.spentUsd, 1.21);
  assert.equal(stop.usd.codexEstimatedUsd, 0.16);
  assert.equal(stop.usd.remainingUsd, 0);
  assert.deepEqual(statusReport(p.cwd, 'demo').taskBudget.usd, stop.usd);
  assert.deepEqual(p.log().map(row => row[0]), ['Architect', 'SpecReviewer', 'Implementer']);
});

test('scope comes from tracked paths and the description, missing providers never trigger a launch', t => {
  const p = project(t);
  mkdirSync(join(p.cwd, 'scripts'));
  writeFileSync(join(p.cwd, 'scripts/demo.js'), '');
  execFileSync('git', ['add', 'scripts/demo.js'], { cwd: p.cwd });
  assert.equal(p.step(request('Fix typo in demo.js')).preview.tier, 'Standard');
  assert.equal(p.step(request('Зміни 100 файлів')).phase, 'over-budget');
  const unclear = p.step(request('Виправ це'));
  assert.equal(unclear.preview.forecast, null);
  assert.equal(unclear.preview.overUsd, null);
  assert.match(unclear.message, /Уточніть опис/);
  rmSync(join(p.bin, 'claude'));
  assert.equal(p.step(request('Fix typo')).phase, 'unavailable');
  assert.ok(!existsSync(p.store));
});

test('a Quick call with no price remains unknown after resume and status', t => {
  const p = project(t);
  writeFileSync(p.prices, '{}');
  const result = p.step(approve(p.step(request('Fix typo'))));
  assert.equal(result.phase, 'budget');
  assert.equal(result.usd.spentUsd, null);
  assert.doesNotMatch(JSON.parse(p.run(['resume', 'demo'])).next, /opsx:quick/);
  assert.equal(statusReport(p.cwd, 'demo').quickCall.usd.remainingUsd, null);
  assert.equal(p.log().length, 1);
});

test('confirmed plan rejects unsafe storage and changed limits without invoking a provider', t => {
  const p = project(t);
  const plan = p.step(request('Додай пошук'));
  mkdirSync(p.store);
  symlinkSync(p.bin, join(p.store, 'prompts'));
  assert.throws(() => p.step(approve(plan)));
  rmSync(join(p.store, 'prompts'));
  assert.equal(p.step(approve(plan)).phase, 'held');
  const limits = join(p.store, 'prompts/demo/limits.json');
  writeFileSync(limits, JSON.stringify({ ...read(limits), costMicros: 50000000 }));
  assert.equal(continuePrompt('demo', p.options).phase, 'blocked');
  assert.equal(p.log().length, 1);
});

test('a taken name or Factory state tracked by Git is reported at the first step, before any approval, with nothing written', t => {
  const p = project(t);
  const files = () => execFileSync('git', ['status', '--porcelain', '--ignored', '--untracked-files=all'], { cwd: p.cwd, encoding: 'utf8' });
  mkdirSync(join(p.store, 'prompts/demo'), { recursive: true });
  writeFileSync(join(p.store, 'prompts/demo/ticket.json'), '{}');
  const before = files();
  const taken = p.step(request('Додай пошук'));
  assert.equal(taken.phase, 'project-blocked');
  assert.equal(taken.reason, 'NAME_TAKEN');
  assert.equal(taken.suggestedName, 'demo-2');
  assert.match(taken.message, /^Назва задачі вже зайнята: demo\. Вільна назва: demo-2\. Нічого не запущено/);
  assert.equal(taken.confirmation, undefined);
  assert.equal(files(), before);
  execFileSync('git', ['add', '-f', '.agents/factory'], { cwd: p.cwd });
  const remedy = 'git rm -r --cached .agents/factory && git commit -m "Stop tracking Factory state"';
  for (const output of [p.step(request('Додай пошук', {}, 'demo-2')),
    JSON.parse(p.run(['prompt', '--json'], JSON.stringify(request('Додай пошук', {}, 'demo-2')), 1))]) {
    assert.equal(output.phase, 'project-blocked');
    assert.equal(output.reason, 'STATE_TRACKED');
    assert.equal(output.next, remedy);
    assert.ok(output.message.startsWith('Стан Factory (.agents/factory/) відстежується в Git.'));
    assert.ok(output.message.endsWith('\n' + remedy));
  }
  execFileSync('git', ['rm', '-r', '-q', '--cached', '.agents/factory'], { cwd: p.cwd });
  const plan = p.step(request('Додай пошук', {}, 'demo-2'));
  assert.equal(plan.phase, 'preview');
  // A change that takes the name between the preview and the approval stops the approval before anything is written.
  mkdirSync(join(p.cwd, 'openspec/changes/demo-2'), { recursive: true });
  const late = p.step(approve(plan));
  assert.equal(late.reason, 'NAME_TAKEN');
  assert.equal(late.suggestedName, 'demo-3');
  assert.ok(!existsSync(join(p.store, 'prompts/demo-2')) && !existsSync(join(p.cwd, '.gitignore')));
  assert.deepEqual(p.log(), []);
});

test('only confirmed Standard launch and continuation consume learning drafts, with unchanged calls and USD', t => {
  const p = project(t);
  const dir = join(p.cwd, 'openspec');
  const incidents = ['first', 'second'].flatMap(topic => ['one', 'two'].map(source => ({
    topic, source, role: 'Implementer', path: 'test', rule: 'Check ' + topic + '.', ref: topic, kind: 'review',
    example: 'Missed ' + source + '.', reason: 'Repeated oversight.', benefit: 'Cover both.',
  })));
  mkdirSync(dir);
  writeFileSync(join(dir, 'learning.json'), JSON.stringify({ version: 1, incidents }));
  const cache = join(p.store, 'learning/cache.json');
  const plan = p.step(request('Додай пошук', { ceilingUsd: 2 }));
  assert.equal(plan.preview.tier, 'Standard');
  assert.equal(plan.learningSuggestion, undefined);
  assert.equal(p.step(request('Migration')).phase, 'analysis-decision');
  assert.equal(existsSync(cache), false);
  const start = p.step(approve(plan));
  assert.equal(start.phase, 'held');
  assert.equal(start.learningSuggestion.mode, 'draft-only');
  const first = start.learningSuggestion.draft.digest;
  assert.deepEqual(read(cache).announced, [first]);
  assert.equal(statusReport(p.cwd, 'demo').learningSuggestion, undefined);
  assert.deepEqual(read(cache).announced, [first]);
  clearHold(p.cwd, 'demo');
  const continued = continuePrompt('demo', p.options);
  assert.equal(continued.phase, 'human-pr');
  assert.equal(continued.usd.spentUsd, 1.68);
  const second = continued.learningSuggestion.draft.digest;
  assert.notEqual(first, second);
  assert.deepEqual(read(cache).announced, [first, second]);
  assert.equal(continuePrompt('demo', p.options).learningSuggestion, undefined);
  assert.deepEqual(p.log().map(([role]) => role), ['Architect', 'SpecReviewer', 'Implementer', 'Reviewer']);
});

test('Quick prompt skips malformed learning inputs and chat instructions keep corrections separate from confirmation', t => {
  const p = project(t);
  mkdirSync(join(p.cwd, 'openspec'));
  writeFileSync(join(p.cwd, 'openspec/learning.json'), '{PRIVATE');
  const quick = p.step(approve(p.step(request('Fix README.md'))));
  assert.equal(quick.phase, 'quick');
  assert.equal(quick.learningWarning, undefined);
  assert.equal(quick.learningSuggestion, undefined);
  assert.equal(existsSync(join(p.store, 'learning')), false);
  const text = readFileSync(new URL('../templates/.agents/commands/factory-prompt.md', import.meta.url), 'utf8');
  const [intake, corrections] = text.split('## Ongoing corrections\n');
  assert.match(intake, /explicit approval of the selected preview/);
  assert.match(intake, /For Quick, previews.*without progress or polling/);
  assert.match(intake, /Never forward raw stderr/);
  assert.match(intake, /Deduplicate by stage, state and attempt.*at most once per minute/);
  assert.match(corrections, /after chat restore/);
  assert.match(corrections, /outer run, verify, resume, confirmed launch, continuation or correction/);
  assert.doesNotMatch(corrections, /factory prompt --|learning decide/);
});

test('localized intake sticks to the returned code, reprices equally and invalidates both approvals', t => {
  const p = project(t);
  const first = p.step({ description: 'Dodaj nową funkcję' });
  assert.equal(first.request.language, 'pl');
  assert.match(first.message, /automatycznie.*krok po kroku/);
  const task = { ...first.request, description: 'Database migration', answers: { mode: 'auto' } };
  const quote = p.step(task);
  assert.match(quote.message, /Użyć pogłębionego planowania dla tego zadania\?.*tak\/nie/);
  const plan = p.step(decide(quote, 'yes'));
  assert.match(plan.message, /Język — polski/);
  for (const code of ['uk', 'en', 'es', 'de', 'fr', 'ja', 'zh']) {
    const updated = p.step({ ...approve(plan), language: code });
    assert.equal(updated.phase, 'analysis-decision');
    assert.equal(updated.request.language, code);
    assert.notEqual(updated.offer.offerDigest, quote.offer.offerDigest);
    assert.equal(updated.offer.combinedUsd, quote.offer.combinedUsd);
    const preview = p.step({ ...decide(updated, 'yes'), confirm: plan.confirmation });
    assert.equal(preview.phase, 'preview');
    assert.notEqual(preview.confirmation, plan.confirmation);
    assert.deepEqual(preview.preview.forecast, plan.preview.forecast);
    assert.doesNotMatch(preview.message, /undefined|Język — polski/);
  }
  for (const language of ['ru', 'ru-RU', 'en-US', 'EN', null, ['uk'], 'uk\nlaunch']) {
    assert.throws(() => p.step({ ...approve(plan), language }));
  }
  const simple = p.step(request('Fix typo'));
  const other = p.step({ ...approve(simple), language: 'pl' });
  assert.equal(other.phase, 'preview');
  assert.notEqual(other.confirmation, simple.confirmation);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('interactive scope preserves Polish, ignores unknown consent and distinguishes declining from cancellation', t => {
  const p = project(t);
  const output = p.run(['prompt', 'Dodaj nową funkcję'], 'automatycznie\nopis\nDatabase migration\nmaybe\nnie\nanuluj\n');
  assert.equal(output.match(/Użyć pogłębionego planowania dla tego zadania\?/g).length, 2);
  assert.match(output, /Doprecyzuj opis.*Zwykły Strict.*Uruchom.*Anulowano/s);
  assert.doesNotMatch(output, /Wybrano pogłębione planowanie/);
  assert.ok(!existsSync(p.store));
  assert.deepEqual(p.log(), []);
});

test('equivalent multilingual migrations use one risk and the same explicit file count', t => {
  const p = project(t);
  for (const text of ['міграція 5 файлів', 'migration 5 files', 'migracja 5 plików', 'migración 5 archivos',
    'Migration 5 Dateien', 'migration 5 fichiers', '移行 5ファイル', '迁移5个文件', 'міграція migration 5 plików']) {
    const quote = p.step(request(text));
    assert.equal(quote.phase, 'analysis-decision', text);
    assert.deepEqual(quote.offer.scope.risks, ['migration']);
    assert.equal(quote.offer.scope.files, 5);
  }
});

test('bundled Codex warning in a Quick launch follows the saved language', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 2, output_tokens: 3 });
  const plan = p.step({ ...request('Fix typo', { Quick: 'codex' }), language: 'pl' });
  const report = JSON.parse(p.run(['prompt', '--json'], JSON.stringify(approve(plan))));
  assert.equal(report.phase, 'quick');
  assert.match(report.codexEstimate.warning, /wbudowany katalog/);
  assert.equal(read(join(p.store, 'prompts/demo/ticket.json')).language, 'pl');
  assert.equal(p.log().length, 1);
});

test('localized launch reports retain runnable commands and replace blocked provider prose', async t => {
  const { launchReport } = await import('../scripts/factory-usd.mjs');
  const p = project(t);
  const dir = join(p.cwd, '.agents/factory/workflows');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'demo.json'), JSON.stringify({ triage: { language: 'pl' } }));
  const report = { phase: 'planning-blocked', next: 'Inspect incomplete analysis', name: 'demo',
    operator: { operatorAction: 'Sprawdź analizę' } };
  assert.equal(launchReport(report, p.cwd).next, 'Sprawdź analizę');
  const next = 'npx agent-orchestrator-kit factory resume demo';
  assert.equal(launchReport({ ...report, next }, p.cwd).next, next);
});

test('Quick exposes a safe exit diagnosis without assigning a cost', t => {
  const p = project(t);
  writeFileSync(join(p.bin, 'claude'), '#!' + process.execPath + "\n" + statusReply.claude + "\nconsole.error('Not logged in PRIVATE'); process.exitCode = 1");
  const output = p.step(approve(p.step(request('Fix typo', { Quick: 'claude' }))));
  assert.equal(output.phase, 'uncertain');
  assert.deepEqual(output.diagnostic, { role: 'Quick', provider: 'claude', reason: 'AUTH', exitCode: 1 });
  assert.equal(output.usd.spentUsd, null);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
});

test('a signed-out Reviewer blocks approved 3+1 before the first analysis and before task storage', t => {
  const p = project(t);
  writeFileSync(join(p.bin, 'codex'), `#!${process.execPath}
    const fs = require('node:fs');
    fs.appendFileSync('checks', process.argv.slice(2).join(' ') + '\\n');
    console.error('Not logged in PRIVATE');
    process.exitCode = 1;
  `, { mode: 0o700 });
  const checks = join(p.cwd, 'checks');
  const req = request('Migration', { Architect: 'claude', Implementer: 'claude', Reviewer: 'codex' });
  for (const count of [1, 2]) {
    const output = p.step(req);
    assert.equal(output.phase, 'auth-blocked');
    assert.equal(output.provider, 'codex');
    assert.deepEqual(output.roles, ['Reviewer']);
    assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
    assert.equal(readFileSync(checks, 'utf8'), 'login status\n'.repeat(count));
    assert.deepEqual(p.log(), []);
    assert.ok(!existsSync(p.store) && !existsSync(join(p.cwd, '.gitignore')));
  }
});

test('Quick authentication failure returns a localized CLI error without creating task state', t => {
  const p = project(t);
  writeFileSync(join(p.bin, 'claude'), `#!${process.execPath}
    console.log('{"loggedIn":false,"email":"PRIVATE"}');
    process.exitCode = 1;
  `);
  const output = JSON.parse(p.run(['prompt', '--json'], JSON.stringify(request('Виправ одрук', { Quick: 'claude' })), 1));
  assert.equal(output.phase, 'auth-blocked');
  assert.deepEqual(output.roles, ['Quick']);
  assert.match(output.message, /увійдіть/);
  assert.doesNotMatch(JSON.stringify(output), /PRIVATE/);
  assert.ok(!existsSync(p.store));
});

test('preview skips invalid logins, respects a global allow-list and never substitutes an explicit choice', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 10, output_tokens: 3 });
  const cli = (...args) => JSON.parse(p.run(['providers', ...args, '--json']));
  assert.deepEqual(cli('codex,claude').order, ['codex', 'claude']);
  const req = request('Add module');
  assert.equal(p.step(req).preview.executors.Architect, 'codex');
  assert.equal(cli('claude').checks.codex, 'disabled');
  assert.equal(p.step(request('Add module', { Reviewer: 'codex' })).phase, 'unavailable');
  writeFileSync(join(p.bin, 'claude'), '#!' + process.execPath + '\nconsole.error("PRIVATE");process.exit(1)');
  assert.equal(p.step(req).phase, 'auth-blocked');
  assert.equal(cli('--reset').order, null);
  const preview = p.step(req);
  assert.deepEqual(preview.preview.available, ['codex']);
  assert.equal(preview.preview.providerStatus.claude, 'AUTH');
  assert.equal(p.step(request('Add module', { Reviewer: 'claude' })).phase, 'auth-blocked');
  assert.doesNotMatch(JSON.stringify(preview), /PRIVATE/);
  p.run(['providers', 'claude,claude'], undefined, 1);
  assert.equal(cli().order, null);
  assert.deepEqual(p.log(), []);
  assert.ok(!existsSync(p.store));
});

test('a login lost between preview and confirmation stops before task creation', t => {
  const p = project(t);
  const preview = p.step(request('Add module', { Architect: 'claude' }));
  assert.equal(preview.phase, 'preview');
  writeFileSync(join(p.bin, 'claude'), '#!' + process.execPath + '\nprocess.exit(1)');
  assert.equal(p.step(approve(preview)).phase, 'auth-blocked');
  assert.ok(!existsSync(p.store));
});

test('continue repairs a saved Codex Reviewer checkpoint with pending work and bills only real calls', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 400, cached_input_tokens: 200, output_tokens: 50 });
  const path = join(p.bin, 'codex');
  const fixture = readFileSync(path, 'utf8').replace('const session = kind', `
    const first = req.role === 'Implementer' && !fs.existsSync('partial');
    if (first) {
      fs.writeFileSync('partial', '1');
      fs.mkdirSync('.agents/factory/holds', { recursive: true });
      fs.writeFileSync('.agents/factory/holds/demo.json', JSON.stringify({kind:'pause'}));
      const tasks = req.changeDir + '/tasks.md';
      fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace('[x] 1.1', '[ ] 1.1'));
    }
    if (req.role === 'Implementer' && !first && !req.previous.includes('1.1')) process.exit(7);
    const session = kind`);
  writeFileSync(path, fixture);
  const preview = p.step(request('Add module', { Architect:'codex', Implementer:'codex', Reviewer:'codex' }));
  assert.equal(p.step(approve(preview)).phase, 'held');
  clearHold(p.cwd, 'demo');
  assert.equal(continuePrompt('demo', p.options).phase, 'held');
  const checkpoint = join(p.store, 'agents/demo.json');
  const old = read(checkpoint);
  assert.equal(old.phase, 'Reviewer');
  assert.equal(old.unreviewed, undefined);
  clearHold(p.cwd, 'demo');
  const result = continuePrompt('demo', p.options);
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  const saved = read(checkpoint);
  assert.deepEqual(saved.phaseCalls.slice(0, 3), old.phaseCalls);
  assert.deepEqual(saved.unreviewed, [1]);
  assert.deepEqual(saved.phaseCalls.map(r => r.phase), ['architect', 'spec-review', 'implementation', 'fix', 'review']);
  assert.equal(saved.usage.tokens, 2250);
  assert.equal(saved.repairs, 1);
  const counters = statusReport(p.cwd, 'demo').taskBudget;
  assert.equal(counters.repairs.used, 0);
  assert.equal(counters.completions.used, 1);
  for (const invalid of [[], [0], [2], [1, 1], [1, 2], null]) {
    writeFileSync(checkpoint, JSON.stringify({ ...saved, unreviewed: invalid }));
    assert.equal(continuePrompt('demo', p.options).phase, 'blocked');
  }
  assert.equal(p.log().length, 5);
});

test('adaptive continuation of a v1 budget stop keeps paid calls and uses the frozen Codex models', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 400, cached_input_tokens: 200, output_tokens: 50 });
  const path = join(p.bin, 'codex');
  const fixture = readFileSync(path, 'utf8').replace('const session = kind', `
    const count = fs.existsSync('calls') ? fs.readFileSync('calls','utf8').trim().split('\\n').length : 0;
    if (req.role === 'Implementer') {
      if (count === 2) {
        const tasks = req.changeDir + '/tasks.md';
        fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace('[x] 1.1', '[ ] 1.1'));
      }
      if (count === 5 && !req.previous.includes('fix the time')) process.exit(3);
      fs.writeFileSync('src.js', 'module.exports = ' + count);
    }
    const session = !spec && role === 'Reviewer' ? 'review-' + count : kind`)
    .replace("verdict: 'APPROVE'", "verdict: count === 4 ? 'REQUEST CHANGES' : 'APPROVE'");
  writeFileSync(path, fixture);
  const preview = p.step(request('Add module', { Architect:'codex', Implementer:'codex', Reviewer:'codex' }));
  assert.equal(p.step(approve(preview)).phase, 'held');
  clearHold(p.cwd, 'demo');
  const checkpoint = join(p.store, 'agents/demo.json');
  const workflow = join(p.store, 'workflows/demo.json');
  const state = read(workflow);
  const old = read(checkpoint);
  const { snapshotHash, executors, originalLimits, effectiveLimits } = old.taskBudget;
  const map = loadProviders(join(p.store, 'prompts/demo/providers.json'));
  delete state.prompt.automation;
  delete old.automation;
  old.binding = createHash('sha256').update(JSON.stringify(['demo', state.identity, state.tier,
    'providers-v1', map.binding, { snapshotHash, executors, originalLimits, effectiveLimits },
    'language-v1', state.triage.language, 'codex-phases-v1', old.phasePlan.digest, true, null,
    'cycle-v1', state.prompt.binaryDigest, 'byRole'])).digest('hex');
  writeFileSync(workflow, JSON.stringify(state));
  writeFileSync(checkpoint, JSON.stringify(old));
  const stopped = continuePrompt('demo', p.options);
  assert.equal(stopped.phase, 'blocked', JSON.stringify(stopped));
  const before = read(checkpoint);
  assert.equal(before.reviewRejected, true, JSON.stringify(stopped));
  delete before.reviewRejected;
  delete before.reviewHistory;
  before.phase = 'budget';
  before.previous = 'Budget stop';
  writeFileSync(checkpoint, JSON.stringify(before));
  const extend = ceilingUsd => continuePrompt('demo', { ...p.options, extension: { feedback: 'fix the time', ceilingUsd } });
  assert.equal(continuePrompt('demo', p.options).phase, 'budget');
  assert.equal(extend(15).phase, 'blocked');
  assert.equal(p.log().length, 5);
  const result = extend(10);
  assert.equal(result.phase, 'human-pr', JSON.stringify(result));
  const after = read(checkpoint);
  assert.deepEqual(after.phaseCalls.slice(0, 5), before.phaseCalls);
  assert.deepEqual(after.phasePlan, before.phasePlan);
  assert.deepEqual(after.phaseCalls.slice(5).map(c => c.phase), ['fix', 're-review']);
  assert.equal(continuePrompt('demo', p.options).phase, 'human-pr');
  assert.equal(p.log().length, 7);
});

test('project checks are frozen on consent, default retries are adaptive and explicit limits stay fixed', t => {
  const p = project(t);
  const path = join(p.cwd, '.agents/factory-checks.json');
  const checks = [['npm', 'test'], ['npm', 'run', 'build']];
  writeFileSync(path, JSON.stringify({ demo: checks }));
  const preview = p.step(request('Add module'));
  assert.deepEqual(preview.preview.automation, { maxRepairs: 10, completions: 2, checks });
  assert.deepEqual(p.step(request('Add module', { repairs: 0 })).preview.automation, { maxRepairs: 0, completions: 0, checks });
  assert.equal(p.step(request('Add module', { repairs: 3 })).preview.automation.maxRepairs, 3);
  assert.deepEqual(p.step(request('Add module', {}, 'other')).preview.automation.checks, []);
  writeFileSync(path, JSON.stringify([['npm', 'test']]));
  assert.equal(p.step(approve(preview)).phase, 'preview');
  assert.deepEqual(p.log(), []);
  writeFileSync(path, '[["sh","-c","echo"]]');
  assert.throws(() => p.step(request('Add module')));
});

test('codex-projection uses compatible cached calls outside the signed forecast', t => {
  const p = project(t);
  installCodex(p, { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 });
  setSession(p, 'gpt-6.2-sol');
  const task = request('Додай пошук', { ceilingUsd: 5 });
  const initial = p.step(task);
  const seed = p.step({ ...task, name: 'seed' });
  const lines = [];
  p.options.progress = line => lines.push(line);
  const held = p.step(approve(seed));
  assert.equal(held.phase, 'held');
  assert.equal(held.codexProjection.spentMicros, 93);
  assert.match(lines.find(line => line.includes('0.000093')), /Codex .*списано \$0\.000093.*базовий прогноз .*з повторами/);
  lines.length = 0;
  clearHold(p.cwd, 'seed');
  const done = continuePrompt('seed', p.options);
  assert.equal(done.phase, 'human-pr');
  const verification = read(join(p.store, 'seed.json'));
  const agents = read(join(p.store, 'agents/seed.json'));
  const workflow = read(join(p.store, 'workflows/seed.json'));
  function sample(name, startedAt) {
    workflow.run.startedAt = agents.plan.startedAt = verification.startedAt = startedAt;
    verification.checks = [{ scope: 'full', status: 'PASS' }];
    for (const [prefix, data] of [['agents/', agents], ['workflows/', workflow], ['', verification]]) {
      writeFileSync(join(p.store, prefix + name + '.json'), JSON.stringify(data));
    }
  }
  sample('seed', 1);
  sample('second', 2);
  sample('third', 3);
  const plan = p.step(task);
  const { codexProjection, phasePlan } = plan.preview;
  const actual = phasePlan.rows.filter(r => ['architect', 'implementation', 'review', 'spec-review'].includes(r.phase))
    .reduce((total, row) => total + codexCostMicros({ tokens: 110, inputTokens: 100, cacheReadTokens: 60, outputTokens: 10 }, row), 0);
  assert.equal(codexProjection.baseMicros, actual);
  assert.equal(codexProjection.sources.fix, 'no-cache');
  assert.equal(done.codexProjection.retryMicros, actual);
  assert.equal(done.codexProjection.spentMicros, actual);
  assert.deepEqual(lines.map(line => line.match(/списано \$([0-9.]+)/)?.[1]).filter(Boolean),
    ['0.000093', '0.000279', '0.000372', '0.000558', '0.000558']);
  assert.match(lines.filter(line => line.includes('списано')).at(-1), /базовий прогноз \$0\.000558.*з повторами \$0\.000558/);
  assert.equal(plan.preview.ceilingUsd, 5);
  assert.equal(plan.preview.initialUsd, initial.preview.initialUsd);
  assert.deepEqual(plan.preview.forecast, initial.preview.forecast);
  sample('duplicate', 3);
  assert.equal(p.step(task).preview.codexProjection.source, 'no-cache');
  // Terra rounds 60 and 61 cached tokens to the same historical charge.
  // Rounding each mean separately still changes the projected call.
  rmSync(join(p.store, 'workflows/duplicate.json'));
  agents.phaseCalls[0].cacheReadTokens++;
  agents.taskBudget.calls[0].cacheRead++;
  agents.taskBudget.calls[0].freshInput--;
  sample('third', 3);
  const updated = p.step(task);
  assert.equal(updated.confirmation, plan.confirmation);
  assert.notEqual(updated.preview.codexProjection.baseMicros, actual);
  writeFileSync(join(p.store, 'agents/third.json'), '{}');
  writeFileSync(join(p.store, 'agents/second.json'), '{}');
  assert.equal(p.step(task).preview.codexProjection.source, 'no-cache');
});
