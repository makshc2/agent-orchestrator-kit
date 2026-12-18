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

// The design agent returns one Markdown design, not a solution with risks and tests, so its schema says so.
export const designReplySchema = {
  type: 'object',
  properties: { summary: { type: 'string', description: 'The design as Markdown with the requested headings. At most ' + ANALYSIS_LIMIT / 2 + ' characters.' } },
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
    summary: { type: 'string', description: 'One line per task. At most ' + reviewLimit + ' characters in all, so keep a passing line short.' },
    verdict: { type: 'string', enum: ['APPROVE', 'REQUEST CHANGES'] },
  },
  required: ['summary', 'verdict'],
  additionalProperties: false,
};

const TASK_ROW = /^(\d+\.\d+ \| (?:✓|✗) \| )(.+)$/u;
const CHEAP_ROW = 40;
const BLOCKER_ROW = 160;

const shorten = (text, cap) => text.length <= cap ? text : text.slice(0, cap - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';

// The longest text each row may keep so that the sum of the lengths is at most `room`.
function rowCap(texts, room, from, to) {
  const total = cap => texts.reduce((sum, text) => sum + Math.min(text.length, cap), 0);
  if (total(to) <= room) return to;
  let low = from;
  let high = to;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (total(middle) <= room) low = middle;
    else high = middle - 1;
  }
  return total(low) <= room ? low : null;
}

// A spec review is a table with a line per task. When it is longer than the limit, cutting the tail drops the last
// tasks and the whole paid review is rejected for a missing row. Shorten the rows instead, passing lines first and
// blockers last, so that every task keeps its line. Anything that is not such a table is left for the plain cut.
function fitTaskRows(summary, limit) {
  const lines = summary.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const rows = lines.map(line => TASK_ROW.exec(line));
  if (rows.filter(Boolean).length < 2 || rows.some(row => row === null)) return summary;
  const prefixes = rows.map(row => row[1]);
  const passing = rows.map(row => row[1].includes('✓'));
  const fixed = prefixes.reduce((sum, prefix) => sum + prefix.length + 1, -1);
  const texts = rows.map(row => row[2]);
  const room = limit - fixed;
  const cheap = texts.filter((_, index) => passing[index]);
  const blockers = texts.filter((_, index) => !passing[index]);
  // First the passing lines give way, the blockers keep what they said.
  const keep = blockers.reduce((sum, text) => sum + text.length, 0);
  let capOk = rowCap(cheap, room - keep, CHEAP_ROW, Math.max(...cheap.map(text => text.length), CHEAP_ROW));
  let capBad = Infinity;
  if (capOk === null) {
    capOk = CHEAP_ROW;
    const left = room - cheap.reduce((sum, text) => sum + Math.min(text.length, CHEAP_ROW), 0);
    capBad = rowCap(blockers, left, BLOCKER_ROW, Math.max(...blockers.map(text => text.length), BLOCKER_ROW));
    if (capBad === null) return summary;
  }
  return lines.map((_, index) => prefixes[index] + shorten(texts[index], passing[index] ? capOk : capBad)).join('\n');
}

// A reviewer answer follows the analysis rules plus a verdict. Its limit is lower: the review becomes the `previous`
// text of the next call and of the checkpoint. The reason stays a fixed category; the raw answer is never kept.
export function normalizeReviewReply(reply) {
  if (!closed(reply, ['summary']) && !closed(reply, ['summary', 'verdict'])) return { invalidReason: 'INVALID_RESPONSE_FIELDS' };
  const { verdict, ...body } = reply;
  const rest = typeof body.summary === 'string' && body.summary.trim().length > reviewLimit
    ? { summary: fitTaskRows(body.summary.trim(), reviewLimit) } : body;
  const answer = normalizeAnalysisReply(rest, reviewLimit);
  if (answer.invalidReason) return answer;
  // An unknown verdict is not a verdict: the conductor receives a summary without one and refuses it.
  return ['APPROVE', 'REQUEST CHANGES'].includes(verdict) ? { ...answer, verdict } : answer;
}
