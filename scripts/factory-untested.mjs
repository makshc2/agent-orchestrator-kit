// What the agents could not check themselves. A role may end its reply with lines that start, at column zero, with
// `NOT_TESTED_V1 ` and say what was not checked, why, and what a person should do to check it. Factory only keeps
// them, cleaned and bounded, so that the person at the end sees what is left for a human. A line never stops, fails
// or changes a run, a malformed one is dropped, and nothing is ever done because of its text.
export const UNTESTED_MARK = 'NOT_TESTED_V1 ';
export const UNTESTED_LINES = 5;
export const UNTESTED_CHARS = 300;
export const UNTESTED_ALL = 8;

const ROLES = ['Implementer', 'Reviewer'];

function clean(value) {
  const flat = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, UNTESTED_CHARS).join('').trim();
}

export function parseUntested(summary) {
  if (typeof summary !== 'string') return [];
  const items = [];
  for (const line of summary.split(/\r?\n/)) {
    if (!line.startsWith(UNTESTED_MARK)) continue;
    const item = clean(line.slice(UNTESTED_MARK.length));
    if (item && !items.includes(item)) items.push(item);
    if (items.length === UNTESTED_LINES) break;
  }
  return items;
}

// The Implementer's latest list plus the last accepted review's. Anything else a damaged checkpoint holds is ignored.
export function finalUntested(run) {
  const by = run?.untestedBy;
  if (!by || typeof by !== 'object' || Array.isArray(by)) return [];
  const seen = new Set();
  const items = [];
  for (const role of ROLES) {
    for (const entry of Array.isArray(by[role]) ? by[role] : []) {
      const item = typeof entry === 'string' ? clean(entry) : '';
      const key = item.toLowerCase();
      if (!item || seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
  }
  return items.slice(0, UNTESTED_ALL);
}

// A new implementation makes the review of the old one history; an accepted review adds its own list.
export function recordUntested(by, role, found, approved) {
  if (role === 'Implementer') return { Implementer: found, Reviewer: [] };
  return { ...by, Reviewer: approved ? found : [] };
}
