import { closed } from '../bin/project-knowledge.js';

const summaryLimit = 4096;
export const analysisReplySchema = {
  type: 'object',
  properties: { summary: { type: 'string', description: 'Concise solution, risks, and tests. At most 4096 characters.' } },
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

export function analysisSummaryReason(summary) {
  if (typeof summary !== 'string') return 'SUMMARY_NOT_STRING';
  if (!summary.trim()) return 'EMPTY_SUMMARY';
  if (summary.length > summaryLimit) return 'SUMMARY_TOO_LONG';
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

export function normalizeAnalysisReply(reply) {
  if (!closed(reply, ['summary'])) return { invalidReason: 'INVALID_RESPONSE_FIELDS' };
  const invalidReason = analysisSummaryReason(reply.summary);
  if (invalidReason === 'SUMMARY_TOO_LONG') {
    const trimmed = reply.summary.trim();
    if (trimmed.length <= summaryLimit) return { summary: trimmed };
    const marker = '\n[truncated]';
    const summary = trimmed.slice(0, summaryLimit - marker.length)
      .replace(/[\uD800-\uDBFF]$/, '').trimEnd();
    return { summary: summary + marker };
  }
  return invalidReason ? { invalidReason } : { summary: reply.summary };
}
