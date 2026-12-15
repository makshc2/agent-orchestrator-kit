import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describeOpenAiCostEstimate } from './openai-cost-estimate.js';

// All cooperating CLI writers share the same critical section, including
// nested collection and moves between active and archived changes.
export function withMetricsLock(projectDir, action, timeoutMs = 2500) {
  const dir = join(projectDir, '.agents', '.hook-state');
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'metrics.lock');
  const deadline = performance.now() + timeoutMs;
  const wait = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (performance.now() >= deadline) {
        throw Object.assign(new Error('Metrics lock busy. Retry after the writer releases .agents/.hook-state/metrics.lock'), { code: 'METRICS_BUSY' });
      }
      Atomics.wait(wait, 0, 0, 25);
    }
  }
  try {
    return action();
  } finally {
    rmSync(lock, { recursive: true });
  }
}

// Each caller needs to know whether its own scan saw all directories.
// An unreadable individual file is a separate, Claude-only collection barrier.
function projectLedgers(cwd, visit, { unreadable, target } = {}) {
  const changes = 'openspec/changes';
  const root = join(cwd, changes);
  let denied;
  let sawTarget = false;
  function directories(folder) {
    let entries;
    try {
      entries = readdirSync(join(cwd, folder), { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      if (error.code !== 'EACCES') throw error;
      denied = folder;
      return [];
    }
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
  }
  function read(filePath) {
    if (filePath === target) sawTarget = true;
    let data;
    try {
      data = JSON.parse(readFileSync(filePath, 'utf8'));
      if (!Array.isArray(data?.sessions)) throw new Error('invalid ledger');
    } catch (error) {
      if (error.code !== 'ENOENT') {
        const folder = relative(root, dirname(filePath));
        console.error('metrics: skipped unreadable metrics.json in', folder);
        unreadable?.push(folder);
      }
      return;
    }
    visit(data, filePath);
  }
  for (const dir of directories(changes)) {
    if (dir === 'archive') {
      for (const name of directories(changes + '/archive')) read(join(root, dir, name, 'metrics.json'));
    } else {
      read(join(root, dir, 'metrics.json'));
    }
  }
  // Listing can fail while a known path remains readable. Inspect the raw
  // target for warnings, since the display ledger has already normalized v1.
  if (denied && target && !sawTarget) read(target);
  return denied;
}

export function projectSourceIds(cwd) {
  const unreadable = [];
  const ids = new Set();
  const denied = projectLedgers(cwd, ledger => {
    for (const session of ledger.sessions) {
      for (const id of rows(session?.sourceIds)) ids.add(String(id));
      for (const id of Object.keys(session?.sourceTotals ?? {})) ids.add(String(id));
    }
  }, { unreadable });
  if (denied) unreadable.push(denied);
  return { ids, unreadable };
}

const counter = n => Number.isSafeInteger(n) && n >= 0;
const rows = value => Array.isArray(value) ? value : [];

const threadPoint = point => typeof point?.sessionId === 'string';

// Thread bases are keyed by thread id. Legacy bases predate thread accounting
// and are keyed by session_id: the owning thread of such a counter is unknown.
function previousSnapshots(cwd, current, threadIds, sessionIds) {
  const threads = new Map();
  const legacy = new Map();
  function consider(best, ids, change, point) {
    if (!ids.has(point?.id) || !counter(point.totalTokens)) return;
    const prev = best.get(point.id);
    if (!prev || point.totalTokens > prev.totalTokens ||
        (point.totalTokens === prev.totalTokens && point.at && !prev.at)) {
      best.set(point.id, { ...point, change });
    }
  }
  function visit(ledger) {
    const known = new Set();
    for (const point of rows(ledger.codexProgress)) {
      if (threadPoint(point)) {
        consider(threads, threadIds, ledger.change, point);
        // Sticky: keeps the session base after the legacy key became a thread key.
        consider(legacy, sessionIds, ledger.change, { id: point.sessionId, totalTokens: point.legacyBase });
        continue;
      }
      consider(legacy, sessionIds, ledger.change, point);
      if (counter(point?.totalTokens)) known.add(point.id);
    }
    for (const session of rows(ledger.sessions)) {
      for (const [id, totalTokens] of Object.entries(session?.sourceTotals ?? {})) {
        if (!sessionIds.has(id) || known.has(id)) continue;
        if (typeof session.sourceSessions?.[id] === 'string') continue;
        const models = rows(session.byModel);
        const platforms = models.length ? models.map(row => row?.platform) : [session.platform];
        if (platforms.every(p => p === 'codex')) consider(legacy, sessionIds, ledger.change, { id, totalTokens });
        else if (new Set(platforms).size > 1 || platforms.some(p => !p)) {
          console.error('metrics: ambiguous legacy platform, skipped Codex baseline in', ledger.change);
        }
      }
    }
  }
  visit(current);
  const denied = projectLedgers(cwd, visit);
  return { threads, legacy, denied };
}

function warnOverlap(event) {
  console.error(`metrics: shared Codex increment ${event.delta} (${event.first}, ${event.second}), owner change and role unknown`);
}

function markOverlap(metrics, point) {
  if (!point.at || !point.change || point.change === metrics.change) return;
  const events = metrics.codexOverlaps ??= [];
  const { id, at, totalTokens, delta } = point;
  const event = { id, ...(threadPoint(point) ? { sessionId: point.sessionId } : {}), at, totalTokens, delta, first: point.change, second: metrics.change };
  if (!events.some(e => e.id === id && e.at === at && e.totalTokens === totalTokens)) events.push(event);
  warnOverlap(event);
}

function increment(value, baseline) {
  return counter(value) && counter(baseline) && value >= baseline ? value - baseline : null;
}

const COMPONENTS = ['inputTokens', 'outputTokens', 'cacheReadTokens'];
const progressKey = point => (threadPoint(point) ? 'thread:' : 'legacy:') + point?.id;

// Called after the time-window and platform checks. Only the returned
// contribution goes into byModel. sourceTotals keeps the absolute counter.
export function attributeCodex(cwd, metrics, sources) {
  const codex = sources.filter(s => s.platform === 'codex');
  if (!codex.length) return sources;
  const { threads, legacy, denied } = previousSnapshots(
    cwd, metrics,
    new Set(codex.map(s => s.id)),
    new Set(codex.map(s => s.threadKnown === true ? s.sessionId : s.id)),
  );
  if (denied) {
    console.error(`metrics: Codex deferred, EACCES listing ${denied}. Restore access and run metrics NAME --collect`);
    return sources.filter(source => source.platform !== 'codex');
  }
  const progress = new Map(rows(metrics.codexProgress).map(p => [progressKey(p), p]));
  const result = [];
  for (const source of sources) {
    if (source.platform !== 'codex') {
      result.push(source);
      continue;
    }
    const { id, at, inputTokens, outputTokens, cacheReadTokens, totalTokens } = source;
    if (!counter(totalTokens)) continue;
    const known = source.threadKnown === true;
    const own = threads.get(id);
    const old = legacy.get(known ? source.sessionId : id);
    let prev = known ? own : (own && (!old || own.totalTokens > old.totalTokens) ? own : old);
    let point = { id, ...(known ? { sessionId: source.sessionId } : {}), at, inputTokens, outputTokens, cacheReadTokens, totalTokens };
    let transition = false;
    if (known && !own && old) {
      const startedAt = Date.parse(source.startedAt);
      const createdAfter = id !== source.sessionId && startedAt > Date.parse(old.at);
      if (!createdAfter) {
        transition = true;
        prev = { totalTokens: Math.min(old.totalTokens, totalTokens) };
        if (source.peak?.totalTokens > totalTokens) point = { ...point, ...source.peak };
        point.legacyBase = old.totalTokens;
      }
    }
    const delta = totalTokens - (prev?.totalTokens ?? 0);
    if (transition) {
      console.error(`metrics: Codex thread ${id} starts from legacy session base ${old.totalTokens}, counter ${totalTokens}, credited ${delta}`);
    }
    if (prev && delta <= 0 && !transition) {
      if (delta === 0 && at === prev.at && prev.delta > 0) markOverlap(metrics, prev);
      continue;
    }
    point.delta = delta;
    if (known && counter(own?.legacyBase)) point.legacyBase = own.legacyBase;
    progress.set(progressKey(point), point);
    (known ? threads : legacy).set(point.id, { ...point, change: metrics.change });
    // A zero-credit transition point is the base of the thread, not a contribution.
    if (transition && !delta) continue;
    const contribution = { ...source, totalTokens: delta, cumulativeTotal: totalTokens };
    for (const key of COMPONENTS) {
      contribution[key] = transition ? null : increment(source[key], prev ? prev[key] : 0);
    }
    const estimate = describeOpenAiCostEstimate(contribution);
    contribution.costUsd = null;
    contribution.costUsdEstimated = estimate?.usd ?? null;
    contribution.costSource = estimate?.costSource ?? null;
    result.push(contribution);
  }
  if (progress.size) metrics.codexProgress = [...progress.values()];
  return result;
}

const dictionary = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.trim().length > 0;

function historicalPlatform(session) {
  if (!dictionary(session) || session.spendSource !== 'adapter' || Object.hasOwn(session, 'sources')) return null;
  const { byModel = [], platform } = session;
  if (!Array.isArray(byModel)) return null;
  if (!byModel.length) return platform;
  const first = byModel[0]?.platform;
  if (platform !== undefined && platform !== first) return null;
  return byModel.every(row => row?.platform === first) ? first : null;
}

function* historicalSourceIds(session) {
  for (const id of rows(session.sourceIds)) {
    if (nonempty(id)) yield id;
  }
  if (!dictionary(session.sourceTotals)) return;
  for (const [id, total] of Object.entries(session.sourceTotals)) {
    if (nonempty(id) && counter(total)) yield id;
  }
}

export function warnAttribution(cwd, metrics, filePath) {
  for (const session of metrics.sessions) {
    const models = rows(session.byModel);
    if (!counter(session.totalTokens) || !models.length || !models.every(r => counter(r?.totalTokens))) continue;
    const total = models.reduce((sum, row) => sum + row.totalTokens, 0);
    if (total !== session.totalTokens) {
      console.error(`metrics: ${session.role} (${session.spendSource}) session=${session.totalTokens} byModel=${total}`);
    }
  }
  let legacyCodex = false;
  const targetClaude = new Set();
  const otherClaude = new Set();
  function inspectHistory(ledger, path) {
    if (ledger.version !== 2 || !nonempty(ledger.change)) return;
    const target = path === filePath;
    if (target !== (ledger.change === metrics.change)) return;
    for (const session of ledger.sessions) {
      const platform = historicalPlatform(session);
      if (platform !== 'claude' && platform !== 'codex') continue;
      const { sourceSessions = {} } = session;
      if (!dictionary(sourceSessions)) continue;
      if (platform === 'claude') {
        if (Object.keys(sourceSessions).length) continue;
        const ids = target ? targetClaude : otherClaude;
        for (const id of historicalSourceIds(session)) ids.add(id);
      } else if (target && !legacyCodex) {
        for (const id of historicalSourceIds(session)) {
          if (Object.hasOwn(sourceSessions, id)) continue;
          legacyCodex = true;
          break;
        }
      }
    }
  }
  const denied = projectLedgers(cwd, (ledger, path) => {
    inspectHistory(ledger, path);
    for (const event of rows(ledger.codexOverlaps)) {
      if (event?.first === metrics.change || event?.second === metrics.change) warnOverlap(event);
    }
  }, { target: filePath });
  if (denied) {
    console.error(`metrics: incomplete project history, EACCES listing ${denied}`);
  }
  if (legacyCodex) {
    console.error('metrics: Codex historical tokens and derived estimates may be unreliable (legacy source format)');
  }
  let shared = 0;
  for (const id of targetClaude) if (otherClaude.has(id)) shared++;
  if (shared) {
    const unit = shared === 1 ? 'row' : 'rows';
    console.error(`metrics: Claude historical tokens and derived estimates may be unreliable (${shared} shared ${unit} across changes)`);
  }
}
