import { closed } from '../bin/project-knowledge.js';

// The one limit for an analysis. The reply, the saved checkpoint and the synthesis prompt all import it: when they
// disagree, a run stops after the three analyses are already paid for. The prompts ask for half of it, because
// authors overshoot, and a longer answer is cut and marked, never rejected.
export const ANALYSIS_LIMIT = 16000;
const reviewLimit = 4096;
export const analysisReplySchema = {
  type: 'object',
  properties: { summary: { type: 'string', description: 'Solution, risks and tests, all three. At most ' + ANALYSIS_LIMIT / 2 + ' characters.' } },
  required: ['summary'],
  additionalProperties: false,
};

const reasons = new Set([
  'INVALID_JSON',
  'INVALID_RESPONSE_FIELDS',
  'SUMMARY_NOT_STRING',
  'EMPTY_SUMMARY',
  'SUMMARY_TOO_LONG',
  'ANSWER_UNREADABLE',
  'INVALID_ANSWER_FILE',
  'INVALID_SESSION_ID',
  'DUPLICATE_SESSION_ID',
  'INVALID_RESPONSE',
]);

export function validAnalysisReason(reason) {
  return reasons.has(reason);
}

export function analysisSummaryReason(summary, limit = ANALYSIS_LIMIT) {
  if (typeof summary !== 'string') return 'SUMMARY_NOT_STRING';
  if (!summary.trim()) return 'EMPTY_SUMMARY';
  if (summary.length > limit) return 'SUMMARY_TOO_LONG';
  return undefined;
}

export function parseAnalysisReply(raw) {
  if (typeof raw !== 'string') return { invalidReason: 'INVALID_JSON' };
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  let reply;
  try {
    reply = JSON.parse(fenced?.[1] ?? trimmed);
  } catch {
    return { invalidReason: 'INVALID_JSON' };
  }
  return normalizeAnalysisReply(reply);
}

export function normalizeAnalysisReply(reply, limit = ANALYSIS_LIMIT) {
  if (!closed(reply, ['summary'])) return { invalidReason: 'INVALID_RESPONSE_FIELDS' };
  const invalidReason = analysisSummaryReason(reply.summary, limit);
  if (invalidReason === 'SUMMARY_TOO_LONG') {
    const trimmed = reply.summary.trim();
    if (trimmed.length <= limit) return { summary: trimmed };
    const marker = '\n[truncated]';
    const summary = trimmed.slice(0, limit - marker.length)
      .replace(/[\uD800-\uDBFF]$/, '').trimEnd();
    return { summary: summary + marker };
  }
  return invalidReason ? { invalidReason } : { summary: reply.summary };
}

export const reviewReplySchema = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'One line per task. At most ' + reviewLimit + ' characters.' },
    verdict: { type: 'string', enum: ['APPROVE', 'REQUEST CHANGES'] },
  },
  required: ['summary', 'verdict'],
  additionalProperties: false,
};

// A reviewer answer follows the analysis rules plus a verdict. Its limit is lower: the review becomes the `previous`
// text of the next call and of the checkpoint. The reason stays a fixed category; the raw answer is never kept.
export function normalizeReviewReply(reply) {
  if (!closed(reply, ['summary']) && !closed(reply, ['summary', 'verdict'])) return { invalidReason: 'INVALID_RESPONSE_FIELDS' };
  const { verdict, ...rest } = reply;
  const answer = normalizeAnalysisReply(rest, reviewLimit);
  if (answer.invalidReason) return answer;
  // An unknown verdict is not a verdict: the conductor receives a summary without one and refuses it.
  return ['APPROVE', 'REQUEST CHANGES'].includes(verdict) ? { ...answer, verdict } : answer;
}
