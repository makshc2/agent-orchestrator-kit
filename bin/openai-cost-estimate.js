function numOrNull(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Standard USD per million tokens. Short context where a model publishes a
// split (≤272K). Pro rows have no cached discount, so cacheRead equals input.
export const RATES = {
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
