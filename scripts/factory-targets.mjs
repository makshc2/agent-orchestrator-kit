// Orientation targets for a whole Factory run: every role and round, cache reads counted like any other token.
// They are fitted to the finished Strict runs on Claude that we have seen (three analyses, a plan, spec reviews, code,
// a code review): 4 files took about 1.0M tokens in 3.5 minutes, 20 files took 12M tokens in 30 minutes. Tokens grow
// faster than the file count because every later turn re-reads a bigger context. The numbers say "about the usual size";
// a task may take half of it or twice as much. Standard has no analyses, so only its floors are lower.
const FLOORS = { Standard: { tokens: 300000, timeMs: 180000 }, Strict: { tokens: 700000, timeMs: 300000 } };
const TOKENS_PER_FILE = 110000;
const MS_PER_FILE = 90000;

function files(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error('Invalid file count');
  return value;
}

const round = (value, step) => Math.round(value / step) * step;

export function expectedTokens(tier, count) {
  if (!Object.hasOwn(FLOORS, tier)) throw Error('Invalid tier');
  return Math.max(FLOORS[tier].tokens, round(TOKENS_PER_FILE * files(count) ** 1.5, 10000));
}

export function expectedTimeMs(tier, count) {
  if (!Object.hasOwn(FLOORS, tier)) throw Error('Invalid tier');
  return Math.max(FLOORS[tier].timeMs, round(MS_PER_FILE * files(count), 10000));
}
