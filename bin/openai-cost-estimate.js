function numOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Standard USD per million tokens. Short context where a model publishes a
// split (≤272K). Pro rows have no cached discount, so cacheRead equals input.
export const RATES = {
  // Standard, short context. https://developers.openai.com/api/docs/pricing/
  // Older releases have per-model rates at https://developers.openai.com/api/docs/models/<model>.
  'gpt-6.3-astra': { input: 8, cacheRead: 0.40, output: 40 },
  'gpt-6.2-astra': { input: 8, cacheRead: 0.40, output: 40 },
  'gpt-6.2-sol': { input: 2, cacheRead: 0.10, output: 10 },
  'gpt-6.1-sol': { input: 2, cacheRead: 0.10, output: 10 },
  'gpt-6.1-terra': { input: 1, cacheRead: 0.05, output: 5 },
  'gpt-6-astra': { input: 10, cacheRead: 1, output: 50 },
  'gpt-6-sol': { input: 2, cacheRead: 0.20, output: 10 },
  'gpt-6-luna': { input: 0.10, cacheRead: 0.01, output: 0.50 },
  'gpt-5.3-codex': { input: 1.75, cacheRead: 0.175, output: 14 },
  'gpt-5.2-codex': { input: 1.75, cacheRead: 0.175, output: 14 },
  'gpt-5.1-codex-max': { input: 1.25, cacheRead: 0.125, output: 10 },
  'gpt-5.1-codex-mini': { input: 0.25, cacheRead: 0.025, output: 2 },
  'gpt-5.1-codex': { input: 1.25, cacheRead: 0.125, output: 10 },
  'gpt-5-codex': { input: 1.25, cacheRead: 0.125, output: 10 },
  'gpt-5.6-sol': { input: 5, cacheRead: 0.5, output: 30 },
  'gpt-5.6-terra': { input: 2, cacheRead: 0.2, output: 12 },
  'gpt-5.6-luna': { input: 0.2, cacheRead: 0.02, output: 1.2 },
  'gpt-5.5-pro': { input: 30, cacheRead: 30, output: 180 },
  'gpt-5.5': { input: 5, cacheRead: 0.5, output: 30 },
  'gpt-5.4-pro': { input: 30, cacheRead: 30, output: 180 },
  'gpt-5.4-mini': { input: 0.75, cacheRead: 0.075, output: 4.5 },
  'gpt-5.4-nano': { input: 0.2, cacheRead: 0.02, output: 1.25 },
  'gpt-5.4': { input: 2.5, cacheRead: 0.25, output: 15 },
  'gpt-5.2-pro': { input: 21, cacheRead: 21, output: 168 },
  'gpt-5.2': { input: 1.75, cacheRead: 0.175, output: 14 },
  'gpt-5.1': { input: 1.25, cacheRead: 0.125, output: 10 },
  'gpt-5-pro': { input: 15, cacheRead: 15, output: 120 },
  'gpt-5-mini': { input: 0.25, cacheRead: 0.025, output: 2 },
  'gpt-5-nano': { input: 0.05, cacheRead: 0.005, output: 0.4 },
  'gpt-5': { input: 1.25, cacheRead: 0.125, output: 10 },
  'gpt-4.1-mini': { input: 0.4, cacheRead: 0.1, output: 1.6 },
  'gpt-4.1': { input: 2, cacheRead: 0.5, output: 8 },
  'gpt-4o-mini': { input: 0.15, cacheRead: 0.075, output: 0.6 },
  'gpt-4o': { input: 2.5, cacheRead: 1.25, output: 10 },
  'o3-pro': { input: 20, cacheRead: 20, output: 80 },
  'o3': { input: 2, cacheRead: 0.5, output: 8 },
};

// A budget requires an exact model or its dated snapshot. A family prefix
// or the fallback for historical spend reports cannot authorize a new call.
export function codexPricingFor(selection) {
  const { model, source } = selection ?? {};
  if (typeof model !== 'string') return null;
  const key = model.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  if (!Object.hasOwn(RATES, key) || (source !== undefined && !['session', 'config'].includes(source))) return null;
  // A confirmed run carries a rate snapshot in its binding. Keep historical
  // charges and resumed calls on those rates even if the table is updated.
  const { input, cacheRead, output } = selection.usdPerMillion ?? RATES[key];
  if (![input, cacheRead, output].every(rate => Number.isFinite(rate) && Number.isSafeInteger(rate * 1000) && rate > 0)
      || cacheRead > input) return null;
  return { model, usdPerMillion: { input, cacheRead, output }, ...(source && { source }) };
}

export function codexCostMicros({ tokens, inputTokens, outputTokens, cacheReadTokens = 0 }, pricing) {
  if (!pricing?.usdPerMillion || ![tokens, inputTokens, outputTokens, cacheReadTokens].every(n => Number.isSafeInteger(n) && n >= 0)
      || inputTokens + outputTokens !== tokens || cacheReadTokens > inputTokens) return null;
  // Rates have at most three decimal places. Sum in nanodollars to avoid
  // floating point rounding at a cap, then round up once per call.
  const { input, cacheRead, output } = pricing.usdPerMillion;
  const nano = (n, rate) => BigInt(n) * BigInt(rate * 1000);
  const total = nano(inputTokens - cacheReadTokens, input) + nano(cacheReadTokens, cacheRead) + nano(outputTokens, output);
  const micros = Number((total + 999n) / 1000n);
  return Number.isSafeInteger(micros) ? micros : null;
}

// Unknown model: short-context gpt-5.4 rates. Cached input stays at 0.1x
// input, the published ratio, instead of the full input rate.
export const FALLBACK_RATES = { input: 2.5, cacheRead: 0.25, output: 15 };

export function ratesForModel(model) {
  const id = String(model || '').toLowerCase();
  return Object.entries(RATES)
    .sort(([a], [b]) => b.length - a.length)
    .find(([prefix]) => id.startsWith(prefix))?.[1] || null;
}

export function estimateOpenAiCostUsd({
  model,
  inputTokens,
  cacheReadTokens,
  outputTokens,
} = {}) {
  const input = numOrNull(inputTokens);
  const cacheRead = numOrNull(cacheReadTokens);
  const output = numOrNull(outputTokens);
  if (input == null && cacheRead == null && output == null) return null;
  const rates = ratesForModel(model) || FALLBACK_RATES;
  const cached = Math.max(0, cacheRead ?? 0);
  const uncached = Math.max(0, (input ?? 0) - cached);
  const usd = (uncached * rates.input + cached * rates.cacheRead + (output ?? 0) * rates.output) / 1e6;
  return Math.round(usd * 10000) / 10000;
}

export function describeOpenAiCostEstimate(args = {}) {
  const usd = estimateOpenAiCostUsd(args);
  if (usd == null) return null;
  return {
    usd,
    costSource: ratesForModel(args.model) ? 'api-estimate' : 'api-estimate-fallback',
  };
}
