import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readVerifierConfig } from '../bin/hooks/workflow/evidence.js';
import { closed } from '../bin/project-knowledge.js';
import { estimateClaudeCostUsd } from '../bin/claude-cost-estimate.js';
import { estimateCursorCostUsd } from '../bin/cursor-cost-estimate.js';
import { codexCostMicros, codexPricingFor } from '../bin/openai-cost-estimate.js';
import { readCodexModel } from '../bin/session-client.js';
import { triage, tiers } from './factory-triage.mjs';
import { cleanDesignInput, designFor, designReason, designTaskText } from './factory-design.mjs';
import { installedProviders, supportsAnalysis } from './factory-providers.mjs';
import { AGENT_ROLES, validName } from './factory-status.mjs';
import { createBudget } from './factory-task-budget.mjs';
import { ceiling, dollars, usdMicros } from './factory-usd.mjs';

const cost = { claude: estimateClaudeCostUsd, cursor: estimateCursorCostUsd };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const fields = ['mode', 'designSource', 'files', 'risk', 'tier', 'ceilingUsd', 'repairs', 'verify', 'Quick', ...AGENT_ROLES];
const riskLabels = {
  security: 'безпека або доступ', migration: 'міграція', 'data-loss': 'втрата даних',
  'breaking-change': 'несумісна зміна', release: 'випуск',
};

function mentionedPaths(cwd, description) {
  const mentions = description.match(/(?:[\p{L}\d_.-]+\/)*[\p{L}\d_-]+\.(?:[cm]?[jt]sx?|vue|svelte|css|scss|html|json|md|py|rb|go|rs|java|php|ya?ml|sql|toml|txt)\b/giu) ?? [];
  const paths = new Set(mentions.map(path => path.replace(/^(?:\.\/)+/, '')));
  const basenames = [...paths].filter(path => !path.includes('/'));
  if (basenames.length) {
    const tracked = spawnSync('git', ['ls-files', '-z', '--', ...basenames.map(file => ':(glob)**/' + file)],
      { cwd, encoding: 'utf8', timeout: 2000, maxBuffer: 256 * 1024 });
    if (tracked.status === 0) {
      const matched = tracked.stdout.split('\0').filter(path => path && !/[\x00-\x1f\x7f]/.test(path));
      for (const path of matched) paths.delete(path.split('/').pop());
      for (const path of matched) paths.add(path);
    }
  }
  return [...paths];
}

function infer(description, verifier, answers, cwd) {
  const paths = mentionedPaths(cwd, description);
  const risks = [
    [/security|credentials?|password|secrets?|\bauth\b|authenticat|authoriz|безпек|парол|секрет|авторизац|автентифікац/iu, 'security'],
    [/migrat|міграц/iu, 'migration'],
    [/data.loss|delete (?:all |user )?data|втрат[аи] даних|видал\S* дан/iu, 'data-loss'],
    [/breaking.change|зворотн\S* сумісніст/iu, 'breaking-change'],
    [/publish|release|реліз|публікац/iu, 'release'],
  ].filter(([pattern]) => pattern.test(description)).map(([, risk]) => risk);
  const broad = /refactor|across|project.wide|frontend.*backend|backend.*frontend|рефактор|усіх модул|всьому проєкт|фронтенд.*бекенд|бекенд.*фронтенд/iu.test(description);
  const small = !broad && (paths.length > 0 || /typo|readme|spelling|label|описку|одрук|друкарськ|текст кнопки|колір кнопки/iu.test(description));
  const explicit = description.match(/(?:^|\s)(\d+)\s*(?:files?\b|файл)/iu);
  const files = answers.files ?? Math.max(paths.length, explicit ? Number(explicit[1]) : broad ? 8 : small ? 1 : 4);
  if (!integer(files, Math.max(paths.length, 1), 10000)) throw Error('Перевірте кількість файлів та згадані шляхи.');
  const local = !broad && files <= 3 && (small || explicit !== null || answers.files !== undefined);
  return {
    description, files, quick: local, local, knownCheck: Boolean(verifier.ok && verifier.baseCommand),
    highRisk: risks.length > 0 || answers.risk === 'high', risks, ...(paths.length && { paths }),
  };
}

function forecast(executors, tokens, repairs, files, codexPricing) {
  // Forecast without cache discounts. Codex uses the same rates as the ledger.
  const shares = { Quick: 100, Architect: 25, Implementer: 55, Reviewer: 20 };
  const breakdown = {};
  const codexTokens = { input: 0, output: 0 };
  let architectUsage;
  for (const [role, provider] of Object.entries(executors)) {
    const extraPercent = ['Implementer', 'Reviewer'].includes(role) ? 25 * repairs : 0;
    const volume = Math.ceil(tokens * shares[role] * (100 + extraPercent) / 10000);
    const outputTokens = Math.ceil(volume * 15 / 100);
    const usage = { tokens: volume, inputTokens: volume - outputTokens, outputTokens };
    if (role === 'Architect') architectUsage = usage;
    if (provider === 'codex') {
      codexTokens.input += usage.inputTokens;
      codexTokens.output += usage.outputTokens;
    }
    const micros = provider === 'codex' ? codexCostMicros(usage, codexPricing) : Math.round(cost[provider](usage) * 1e6);
    if (!Number.isSafeInteger(micros) || micros <= 0) return { baseline: null };
    breakdown[role] = Math.ceil(micros / 10000) / 100;
  }
  const total = Object.values(breakdown).reduce((sum, usd) => sum + Math.round(usd * 100), 0);
  const providers = Object.values(executors);
  const basis = providers.every(p => p === 'codex') ? 'model-rates' : providers.includes('codex') ? 'mixed-rates' : 'fallback-rates';
  const baseline = { usd: total / 100, breakdown, files, basis, tokens, ...(codexPricing && { codexTokens }) };
  return { baseline, architectUsage };
}

function scopeReasons(scope, assessment) {
  const sensitive = (assessment.reasons ?? []).filter(r => r.code.startsWith('sensitive-path:'));
  return [
    ...(scope.files ? ['Очікувана кількість файлів — ' + scope.files + (scope.paths ? ' (' + scope.paths.join(', ') + ')' : '') + '.'] : []),
    ...(scope.highRisk ? ['Високий ризик' + (scope.risks?.length ? ' (' + scope.risks.map(r => riskLabels[r]).join(', ') + ')' : '') + ' вимагає Strict.'] : []),
    ...(assessment.reasons?.some(r => r.code === 'wide-sensitive-scope')
      ? ['Широка зміна зачіпає чутливі шляхи й вимагає Strict.'] : []),
    ...sensitive.map(r => 'Чутливий шлях ' + r.code.split(':')[1] + '.'),
  ];
}

export function quoteAnalysis({ cwd, name, ticket, assessment, settings, baseline, architectUsage, binaries, verifier, limits, codexPricing }) {
  if (assessment.recommended !== 'Strict' || ticket.tier !== 'Strict') return null;
  const { executors } = settings;
  const readOnly = supportsAnalysis({ provider: executors.Architect });
  if (!readOnly) return { reason: '3+1 недоступний. Вибраний Architect не підтримує режим лише для читання. Залишається звичайний Strict.' };

  // Synthesis takes the original Architect call. Each extra session uses its already rounded price.
  const architect = Math.round(baseline?.breakdown?.Architect * 100);
  const extra = 3 * architect;
  const total = Math.round(baseline?.usd * 100) + extra;
  if (!architectUsage || !(architect > 0) || !Number.isSafeInteger(total * 10000)) {
    return { reason: '3+1 недоступний. Не вдалося оцінити додаткові виклики. Залишається звичайний Strict.' };
  }
  const combined = {
    ...baseline, usd: total / 100, tokens: baseline.tokens + 3 * architectUsage.tokens,
    breakdown: { ...baseline.breakdown, Architect: (architect + extra) / 100 },
  };
  const rates = {};
  for (const provider of new Set(Object.values(executors))) {
    rates[provider] = provider === 'codex' ? codexPricing.usdPerMillion : {
      input: cost[provider]({ inputTokens: 1e6 }), output: cost[provider]({ outputTokens: 1e6 }),
    };
  }
  const offer = {
    name, description: settings.description ?? ticket.description,
    scope: { files: ticket.files, ...(ticket.paths && { paths: ticket.paths }), highRisk: ticket.highRisk, risks: ticket.risks },
    reasons: [...scopeReasons(ticket, assessment), ...(ticket.design ? designReason(ticket.design) : [])],
    baselineUsd: baseline.usd, extraUsd: extra / 100, combinedUsd: combined.usd,
    ceilingUsd: settings.ceilingUsd, basis: baseline.basis, rates, executors,
  };
  if (codexPricing) {
    const multiplier = executors.Architect === 'codex' ? 3 : 0;
    const increment = { input: multiplier * architectUsage.inputTokens, output: multiplier * architectUsage.outputTokens };
    const { input, output } = baseline.codexTokens;
    combined.codexTokens = { input: input + increment.input, output: output + increment.output };
    offer.codexPricing = codexPricing;
    offer.codexTokens = { baseline: baseline.codexTokens, extra: increment, combined: combined.codexTokens };
  }
  offer.offerDigest = digest(['factory-analysis-offer-v1', cwd, name, ticket, settings, assessment,
    baseline, combined, offer, binaries, readOnly, verifier, limits]);
  return { offer, combined };
}

const question = (request, field, message, choices, suggested) =>
  ({ phase: 'question', request, field, message, choices, suggested });

function decisionOf(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (closed(value, ['offerDigest', 'answer']) && typeof value.offerDigest === 'string'
      && /^[a-f0-9]{64}$/.test(value.offerDigest) && typeof value.answer === 'string') {
    if (!value.answer.trim()) return null;
    if (['yes', 'no'].includes(value.answer)) return { offerDigest: value.offerDigest, answer: value.answer };
  }
  throw Error('Некоректне рішення 3+1. Потрібні offerDigest і відповідь yes або no.');
}

function quoteMessage(offer) {
  const { name, description, executors, baselineUsd, extraUsd, combinedUsd, ceilingUsd, codexPricing, codexTokens } = offer;
  const money = usd => dollars(usdMicros(usd));
  return [
    'Задача ' + name + ' — ' + description,
    ...offer.reasons,
    'Strict · Architect → ' + executors.Architect + '. Три незалежні сесії одночасно аналізують задачу в режимі лише для читання.',
    'Четверта сесія порівнює рішення й пише один план OpenSpec замість звичайного виклику Architect.',
    'Орієнтовно за звичайний Strict ' + money(baselineUsd) + ', за три додаткові виклики ' + money(extraUsd)
      + ', разом ' + money(combinedUsd) + '. Стеля ' + money(ceilingUsd) + '.',
    ...Object.entries(offer.rates).filter(([provider]) => provider !== 'codex').map(([provider, rates]) =>
      'Довідкові ставки ' + provider + ' за 1 млн токенів — вхід $' + rates.input + ', вихід $' + rates.output + '.'),
    ...(codexPricing ? [codexDescription(codexPricing, codexTokens.baseline),
      'Додатково для Codex ' + codexTokens.extra.input + ' вхідних і ' + codexTokens.extra.output
        + ' вихідних токенів. Разом ' + codexTokens.combined.input + ' вхідних і ' + codexTokens.combined.output
        + ' вихідних. Оцінка Codex входить до стелі.'] : []),
    'Додати аналіз 3+1 для цієї задачі? (так/ні, yes/no, уточнити опис — scope, скасувати — cancel)',
  ].join('\n');
}

export function planPrompt(input, cwd) {
  const { description, name = 'task-' + randomUUID().slice(0, 12).replace('-', ''), answers = {} } = input ?? {};
  if (typeof description !== 'string' || !description.trim() || description.length > 16000
      || !validName(name) || !answers || typeof answers !== 'object' || Array.isArray(answers)
      || Object.keys(answers).some(key => !fields.includes(key))
      || Object.keys(input).some(key => !['description', 'name', 'answers', 'analysisDecision', 'confirm'].includes(key))) {
    throw Error('Некоректний опис задачі або параметри Factory.');
  }
  const request = { name, description: cleanDesignInput(description), answers: { ...answers } };
  if (answers.designSource !== undefined) request.answers.designSource = cleanDesignInput(answers.designSource);
  const decision = decisionOf(input.analysisDecision);
  const ask = (...args) => question(request, ...args);
  if (!Object.hasOwn(answers, 'mode')) return ask('mode', 'Налаштувати все автоматично чи пройти крок за кроком?', ['auto', 'guided']);
  if (!['auto', 'guided'].includes(answers.mode)) throw Error('Виберіть auto або guided.');
  const guided = answers.mode === 'guided';
  const design = designFor(request.description, request.answers.designSource, cwd);
  if (design?.question) return ask('designSource', design.question, null);
  const verifier = readVerifierConfig(cwd);
  const scope = infer(designTaskText(request.description, design), verifier, answers, cwd);
  if (design) scope.quick = false;
  if (guided && answers.files === undefined) return ask('files', 'Скільки файлів орієнтовно зміниться?', null, scope.files);
  if (guided && !scope.highRisk && answers.risk === undefined) {
    return ask('risk', 'Є ризик для безпеки, даних або сумісності?', ['normal', 'high'], 'normal');
  }
  if (answers.risk !== undefined && !['normal', 'high'].includes(answers.risk)) throw Error('Невідомий рівень ризику.');
  const assessment = triage(scope);
  const allowed = tiers.slice(tiers.indexOf(assessment.recommended));
  if (guided && allowed.length > 1 && answers.tier === undefined) {
    return ask('tier', 'Який рівень перевірок обрати?', allowed, allowed[0]);
  }
  const tier = answers.tier ?? allowed[0];
  if (!allowed.includes(tier)) throw Error('Мінімально допустимий рівень для цієї задачі — ' + allowed[0] + '.');
  const quick = tier === 'Quick';
  const available = installedProviders();
  const detected = available.codex && readCodexModel();
  const choices = detected?.source === 'session'
    ? ['codex', ...Object.keys(available).filter(provider => provider !== 'codex')]
    : Object.keys(available);
  if (!choices.length) return { phase: 'unavailable', request, message: 'Не знайдено claude, codex або cursor-agent у PATH. Перевірте встановлення та доступ.' };
  const executors = {};
  for (const role of quick ? ['Quick'] : AGENT_ROLES) {
    if (guided && choices.length > 1 && answers[role] === undefined) {
      return ask(role, 'Хто виконує роль ' + role + '?', choices, choices[0]);
    }
    const provider = answers[role] ?? choices[0];
    if (!choices.includes(provider)) throw Error('Вибраний виконавець недоступний.');
    executors[role] = provider;
  }
  const usesCodex = Object.values(executors).includes('codex');
  const codexPricing = usesCodex && codexPricingFor(detected);
  if (usesCodex && !codexPricing) {
    const model = /^(?:gpt-|o\d)[a-z0-9._-]{0,76}$/i.test(detected?.model ?? '') ? ' ' + detected.model : '';
    const message = detected
      ? 'Немає перевірених тарифів для моделі Codex' + model + '. Виберіть іншу модель у Codex або іншого виконавця.'
      : 'Не вдалося визначити модель Codex. Запустіть Factory з активної сесії Codex або вкажіть model у файлі config.toml вашого профілю Codex.';
    return { phase: 'unavailable', request, message };
  }

  const strict = tier === 'Strict';
  const repairs = quick ? 0 : answers.repairs ?? (strict ? 2 : 1);
  const verify = quick ? 1 : answers.verify ?? (strict ? 3 : 2);
  if (!integer(repairs, 0, 10) || !integer(verify, 1, 10)) throw Error('Допустимо 0–10 виправлень і 1–10 перевірок.');
  if (guided && !quick && answers.repairs === undefined) return ask('repairs', 'Скільки виправлень після рев’ю дозволити?', null, repairs);
  if (guided && !quick && answers.verify === undefined) return ask('verify', 'Скільки спроб перевірки дозволити?', null, verify);
  const defaultCap = ceiling();
  if (guided && answers.ceilingUsd === undefined) return ask('ceilingUsd', 'Яка стеля в доларах для цієї задачі?', null, defaultCap / 1e6);
  const cap = answers.ceilingUsd === undefined ? defaultCap : usdMicros(answers.ceilingUsd);
  const ticket = { ...scope, tier, budget: verify, ...(design && { design }) };
  let tokens = 25000 * scope.files;
  let samples = 0;
  let taskLimits;
  if (!quick) {
    const base = (floor, timeMs) => ({
      tokens: Math.max(floor, 25000 * scope.files) + (design?.extraTokens ?? 0), timeMs, repairs, verify,
    });
    ticket.taskBudget = {
      profile: { executors, Standard: base(80000, 300000), Strict: base(180000, 600000) },
      global: { tokens: 250000000, timeMs: 3600000, repairs, verify }, mode: 'advisory',
    };
    const { calculation } = createBudget(cwd, name, tier, ticket.taskBudget, verify);
    taskLimits = calculation.limits;
    tokens = calculation.limits.tokens;
    samples = calculation.history.accepted;
  }
  const words = request.description.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  const unclear = !design && !scope.paths && answers.files === undefined && !samples && !scope.highRisk
    && words.every(word => ['це', 'будь', 'ласка', 'зроби', 'виправ', 'do', 'it', 'this', 'fix', 'help', 'please'].includes(word));
  const { baseline, architectUsage } = unclear ? { baseline: null } : forecast(executors, tokens, repairs, scope.files, codexPricing);
  const binaries = Object.values(executors).map(provider => available[provider]);
  const settings = {
    mode: answers.mode, description: request.description, files: scope.files, risk: answers.risk ?? (scope.highRisk ? 'high' : 'normal'),
    tier, executors, repairs, verify, ceilingUsd: cap / 1e6,
  };
  const analysis = quoteAnalysis({ cwd, name, ticket, assessment, settings, baseline, architectUsage,
    binaries, verifier, limits: taskLimits, codexPricing });
  if (analysis?.offer) {
    const { offer } = analysis;
    if (decision?.offerDigest !== offer.offerDigest) {
      return { phase: 'analysis-decision', request, offer, message: quoteMessage(offer) };
    }
    request.analysisDecision = decision;
  } else if (decision?.answer === 'yes') {
    throw Error('Для цієї задачі аналіз 3+1 недоступний.');
  }
  const enhanced = request.analysisDecision?.answer === 'yes';
  const estimate = enhanced ? analysis.combined : baseline;
  const forecastMicros = estimate && usdMicros(estimate.usd);
  const initial = Math.min(cap, forecastMicros ?? 1000000);
  const limits = { repairs, costMicros: cap, initialCostMicros: initial };
  const reasons = [
    ...(design ? designReason(design) : []),
    ...scopeReasons(scope, assessment),
    ...(!scope.knownCheck ? ['Немає налаштованої повної перевірки, Quick недоступний.'] : []),
    ...(tier !== allowed[0] ? ['Рівень підвищено за вашим вибором.'] : []),
    ...(choices[0] === 'claude' && Object.values(executors).includes('claude')
      ? ['Claude має пріоритет, бо може повертати вартість у доларах.'] : []),
    ...(analysis?.reason ? [analysis.reason] : []),
    ...(analysis?.offer ? [enhanced ? 'Обрано 3+1. Три незалежні аналізи й один синтез плану.' : 'Звичайний Strict. Один початковий виклик Architect.'] : []),
    quick ? 'Одна сесія Quick.' : 'До трьох спроб запису плану, незалежне рев’ю плану, реалізація та незалежне рев’ю коду.',
    ...(samples ? ['Враховано подібні локальні запуски (' + samples + ').'] : []),
  ];
  const over = estimate ? Math.max(0, forecastMicros - cap) : null;
  const preview = {
    ...(design && { design }),
    ...(codexPricing && { codexPricing }),
    tier, executors, reasons, repairs, verify, initialUsd: initial / 1e6, ceilingUsd: cap / 1e6,
    forecast: estimate, overUsd: over === null ? null : over / 1e6, available: choices,
  };
  const message = [
    ...(analysis?.offer ? ['Задача ' + name + ' — ' + request.description] : []),
    tier + ' · ' + Object.entries(executors).map(([role, provider]) => role + ' → ' + provider).join(', '),
    ...reasons,
    'Виправлень до ' + repairs + ', перевірок до ' + verify + '.',
    'Початковий бюджет ' + dollars(initial) + ', стеля ' + dollars(cap) + '.',
    estimate ? 'Орієнтовно ' + dollars(forecastMicros) + ' за довідковими ставками. ' +
      Object.entries(estimate.breakdown).map(([role, usd]) => role + ' ' + dollars(usdMicros(usd))).join(', ') + '.'
      : 'Прогноз недоступний. Уточніть опис або кількість файлів для оцінки.',
    ...(over ? ['Прогноз перевищує стелю на ' + dollars(over) + '. Змініть суму або обсяг задачі чи скасуйте запуск.'] : []),
    ...(over && enhanced ? ['Щоб повернутися до звичайного Strict за тієї самої стелі, відмовтеся від 3+1 (ні/no).'] : []),
    'Виконавці отримають опис і доступ до проєкту. Наявність CLI не гарантує входу.',
    ...(codexPricing ? [codexDescription(codexPricing, estimate?.codexTokens)] : []),
    'Один виклик може перевищити залишок. Без даних для обліку наступний виклик не стартує.',
  ].join('\n');
  const confirmation = digest(['factory-prompt-confirm-v1', cwd, name, ticket, preview, limits, verifier.baseDigest, binaries, request.analysisDecision]);
  return { phase: over ? 'over-budget' : 'preview', request, preview, message, ticket, limits, confirmation };
}

function codexDescription({ model, source, usdPerMillion: rates }, tokens) {
  const origin = source === 'session' ? 'активна сесія' : 'config.toml';
  const volume = tokens ? ' Прогноз для Codex враховує ' + tokens.input.toLocaleString('uk-UA')
    + ' вхідних і ' + tokens.output.toLocaleString('uk-UA') + ' вихідних токенів без знижки за кеш.' : '';
  return 'Codex ' + model + ' (' + origin + '). Стандартна оцінка API за 1 млн токенів — вхід $' + rates.input
    + ', вхід із кешу $' + rates.cacheRead + ', вихід $' + rates.output + '.' + volume + ' Сума в рахунку може відрізнятися.';
}
