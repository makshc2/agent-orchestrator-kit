import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';

const count = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const meters = ['tokens', 'costMicros'];
const dimensions = ['tokens', 'timeMs', 'repairs', 'verify'];
const counters = ['accepted', 'missing', 'unreliable', 'invalid', 'duplicate'];
const providers = ['codex', 'claude', 'cursor', 'grok', 'grok-cursor'];
const roles = ['Architect', 'Implementer', 'Reviewer'];

function fields(value, allowed) {
  return record(value) && Object.keys(value).length > 0 && Object.keys(value).every(k => allowed.includes(k));
}

function caps(input, global = false) {
  if (!global && !fields(input, meters)) throw Error('Invalid limits');
  const out = {};
  for (const key of meters) {
    if (Object.hasOwn(input, key)) {
      if (!count(input[key]) || !input[key]) throw Error('Invalid cap');
      out[key] = input[key];
    }
  }
  return out;
}

export function normalizeLimits(input) {
  if (!count(input?.repairs) || !fields(input, ['repairs', ...meters, 'roles', 'reviewerReserve'])) {
    throw Error('Invalid limits');
  }
  const limits = { repairs: input.repairs, ...caps(input, true) };
  if (input.roles !== undefined) {
    if (!fields(input.roles, roles)) throw Error('Invalid roles');
    limits.roles = {};
    for (const role of roles) {
      if (Object.hasOwn(input.roles, role)) limits.roles[role] = caps(input.roles[role]);
    }
  }
  if (input.reviewerReserve !== undefined) {
    limits.reviewerReserve = caps(input.reviewerReserve);
    for (const [key, amount] of Object.entries(limits.reviewerReserve)) {
      if (!limits[key] || amount > limits[key] || amount > (limits.roles?.Reviewer?.[key] ?? Infinity)) {
        throw Error('Invalid reserve');
      }
    }
  }
  return limits;
}

export function allowance(limits, run, role) {
  const remaining = { repairs: limits.repairs - run.repairs };
  for (const key of meters) {
    let balance = Infinity;
    if (limits[key] !== undefined) {
      if (run.usage[key] === null) return null;
      balance = limits[key] - run.usage[key];
      const reserved = limits.reviewerReserve?.[key];
      if (role !== 'Reviewer' && reserved) {
        balance -= Math.max(0, reserved - run.byRole.Reviewer[key]);
      }
    }
    const cap = limits.roles?.[role]?.[key];
    if (cap !== undefined) {
      const used = run.byRole[role][key];
      if (used === null) return null;
      balance = Math.min(balance, cap - used);
    }
    if (balance <= 0) return null;
    if (balance !== Infinity) remaining[key] = balance;
  }
  return remaining;
}

export function effectiveLimits(originalLimits, snapshot) {
  const original = normalizeLimits(originalLimits);
  const { tokens, repairs } = snapshot.calculation.limits;
  return normalizeLimits({
    ...original,
    ...(!advisoryBudget(snapshot) && { tokens: Math.min(original.tokens ?? Infinity, tokens) }),
    repairs: Math.min(original.repairs, repairs),
  });
}

export function advisoryBudget(snapshot) {
  return snapshot?.version === 2 && snapshot.inputs.config.mode !== 'hard';
}

export function raisedTokenLimits(originalLimits, snapshot, tokens, limits = effectiveLimits(originalLimits, snapshot)) {
  requireValid(count(limits.tokens) && count(tokens) && tokens > limits.tokens
    && tokens <= snapshot.calculation.ceilings.tokens
    && (snapshot.version === 2 || tokens <= (originalLimits.tokens ?? Infinity)));
  return { ...limits, tokens };
}

function requireValid(condition) {
  if (!condition) throw Error('Invalid taskBudget');
}

function exact(value, keys) {
  return record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function vector(value, partial = false) {
  requireValid(partial ? fields(value, dimensions) : exact(value, dimensions));
  for (const [key, amount] of Object.entries(value)) {
    requireValid(count(amount) && (key === 'repairs' || amount > 0));
  }
}

function validateInputs({ tier, config, budget }) {
  requireValid(['Standard', 'Strict'].includes(tier) && (budget === null || (count(budget) && budget > 0)));
  requireValid(fields(config, ['profile', 'global', 'override', 'mode'])
    && (!Object.hasOwn(config, 'mode') || ['advisory', 'hard'].includes(config.mode)));
  const { profile, global } = config;
  requireValid(exact(profile, ['executors', 'Standard', 'Strict']) && exact(profile.executors, roles));
  const labels = Object.values(profile.executors);
  requireValid(labels.every(label => label === 'adapter') || labels.every(label => providers.includes(label)));
  vector(profile.Standard);
  vector(profile.Strict);
  vector(global);
  if (Object.hasOwn(config, 'override')) vector(config.override, true);
}

function calculate({ tier, config, budget }, history) {
  const base = config.profile[tier];
  const ceilings = { ...config.global };
  if (budget !== null) ceilings.verify = Math.min(ceilings.verify, budget);
  const recommended = {};
  const override = config.override ?? {};
  for (const key of dimensions) {
    requireValid((override[key] ?? 0) <= ceilings[key]);
    recommended[key] = Math.min(ceilings[key], Math.max(base[key], history.maximum?.[key] ?? 0));
  }
  return { base, history, ceilings, recommended, override, limits: { ...recommended, ...override } };
}

function snapshotOf(inputs, history, version = 2) {
  const snapshot = { version, inputs, calculation: calculate(inputs, history) };
  const canonical = JSON.stringify(snapshot, (_, value) => record(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
  return { ...snapshot, hash: createHash('sha256').update(canonical).digest('hex') };
}

export function createBudget(cwd, name, tier, config, budget = null) {
  const inputs = { tier, config, budget };
  validateInputs(inputs);
  return snapshotOf(inputs, collectHistory(cwd, name, tier, config.profile.executors));
}

export function checkBudget(workflow) {
  if (!workflow || !Object.hasOwn(workflow, 'taskBudget')) return null;
  const snapshot = workflow.taskBudget;
  const inputs = snapshot?.inputs;
  requireValid(exact(inputs, ['tier', 'config', 'budget']));
  validateInputs(inputs);
  requireValid(workflow.tier === inputs.tier || workflow.tier === 'Strict');
  const history = snapshot.calculation?.history;
  requireValid(exact(history, [...counters, 'maximum']) && counters.every(key => count(history[key]))
    && history.missing <= history.accepted);
  // Observations, unlike limits, may consume zero tokens or milliseconds.
  const maximum = history.maximum;
  requireValid(history.accepted === 0 ? maximum === null
    : exact(maximum, dimensions) && dimensions.every(key => count(maximum[key])) && maximum.verify > 0);
  requireValid([1, 2].includes(snapshot.version) && (snapshot.version === 2 || !Object.hasOwn(inputs.config, 'mode'))
    && equal(snapshot, snapshotOf(inputs, history, snapshot.version)) && workflow.budget === snapshot.calculation.limits.verify);
  const { attempts, reservation, success } = workflow;
  requireValid(count(attempts) && attempts <= workflow.budget);
  // Factory numbers are absolute within a plan. Only workflow attempts spend this budget.
  if (reservation !== undefined) {
    requireValid(attempts > 0 && success === undefined && count(reservation) && count(reservation + 1));
  }
  if (success !== undefined) requireValid(attempts > 0 && count(success) && success > 0);
  return snapshot;
}

function checkPhase(run, byRole) {
  const a = byRole.Architect.attempts;
  const i = byRole.Implementer.attempts;
  const r = byRole.Reviewer.attempts;
  if (a === 0) {
    requireValid(run.phase === 'budget' && run.planningRepairs === 0 && run.repairs === 0);
    return;
  }
  requireValid(a === run.planningRepairs + 1);
  const phase = run.phase === 'uncertain' ? run.reserved : run.phase;
  if (['Architect', 'planning', 'planning-blocked', 'review'].includes(phase)) {
    requireValid(i === 0 && run.repairs === 0);
  } else if (phase === 'budget') {
    requireValid(i === run.repairs + 1 || (i === run.repairs && i === r));
  } else if (phase === 'Implementer' && run.phase !== 'uncertain') {
    requireValid(i === r && i === run.repairs);
  } else if (phase === 'Implementer' || (phase === 'Reviewer' && run.phase !== 'uncertain')) {
    requireValid(i === r + 1 && i === run.repairs + 1);
  } else {
    requireValid(['Reviewer', 'blocked', 'verify'].includes(phase) && i === r && r === run.repairs + 1);
  }
}

export function validateCharges(run, snapshot) {
  const data = run?.taskBudget;
  const legacyRaise = Object.hasOwn(data ?? {}, 'raisedTokens');
  const raised = Object.hasOwn(data ?? {}, 'tokenRaises');
  const keys = ['snapshotHash', 'executors', 'originalLimits', 'effectiveLimits', 'charges'];
  requireValid(!(legacyRaise && raised) && exact(data, legacyRaise ? [...keys, 'raisedTokens'] : raised ? [...keys, 'tokenRaises'] : keys)
    && data.snapshotHash === snapshot.hash && equal(data.executors, snapshot.inputs.config.profile.executors));
  const { originalLimits, charges } = data;
  let limits = effectiveLimits(originalLimits, snapshot);
  const raises = legacyRaise ? [{ after: run.planningRepairs + 1, tokens: data.raisedTokens }] : raised ? data.tokenRaises : [];
  requireValid(Array.isArray(charges) && Array.isArray(raises) && (!raised || raises.length > 0)
    && raises.every((entry, index) => exact(entry, ['after', 'tokens']) && count(entry.after)
      && entry.after > (raises[index - 1]?.after ?? 0) && entry.after <= charges.length)
    && count(run.planningRepairs) && run.planningRepairs <= 2
    && count(run.repairs) && run.repairs <= limits.repairs);
  const uncertain = run.phase === 'uncertain';
  requireValid(uncertain ? roles.includes(run.reserved) : !Object.hasOwn(run, 'reserved'));
  requireValid(roles.every(role => count(run.byRole?.[role]?.attempts)));
  const calls = roles.reduce((sum, role) => sum + run.byRole[role].attempts, 0);
  // The durable reservation may precede the reply, or still be open after accounting it.
  requireValid(calls === charges.length || (uncertain && calls === charges.length + 1));
  const usage = { tokens: 0, costMicros: 0 };
  const byRole = Object.fromEntries(roles.map(role => [role, { attempts: 0, ...usage }]));
  const deadline = advisoryBudget(snapshot) ? Infinity : snapshot.calculation.limits.timeMs;
  let nextRaise = 0;
  let timeMs = 0;
  for (let index = 0; index < calls; index++) {
    const position = index - run.planningRepairs - 1;
    const role = position < 0 ? 'Architect' : position % 2 ? 'Reviewer' : 'Implementer';
    const repairs = position < 0 ? 0 : Math.floor(position / 2);
    const last = index === calls - 1;
    if (last && uncertain) requireValid(role === run.reserved);
    const remaining = allowance(limits, { usage, byRole, repairs }, role);
    requireValid(repairs <= run.repairs && remaining && timeMs !== null && timeMs < deadline);
    byRole[role].attempts++;
    if (index === charges.length) break;
    const charge = charges[index];
    requireValid(exact(charge, ['role', ...meters, 'timeMs']) && charge.role === role && count(charge.timeMs));
    timeMs += charge.timeMs;
    let exceeded = timeMs > deadline;
    let tokenOverrun = false;
    if (!count(timeMs)) timeMs = null;
    for (const key of meters) {
      const value = charge[key];
      requireValid(value === null || count(value));
      const overrun = remaining[key] !== undefined && (value === null || value > remaining[key]);
      if (key === 'tokens') tokenOverrun = overrun;
      else if (overrun) exceeded = true;
      for (const row of [usage, byRole[role]]) {
        const sum = row[key] === null || value === null ? null : row[key] + value;
        if (sum !== null && !count(sum)) exceeded = true;
        row[key] = count(sum) ? sum : null;
      }
    }
    const increase = raises[nextRaise];
    if (increase?.after === index + 1) {
      limits = raisedTokenLimits(originalLimits, snapshot, increase.tokens, limits);
      requireValid(!exceeded && count(usage.tokens) && usage.tokens <= limits.tokens
        && byRole[role].tokens !== null && byRole[role].tokens <= (limits.roles?.[role]?.tokens ?? Infinity));
      if (legacyRaise) requireValid(timeMs < deadline
        && allowance(limits, { usage, byRole, repairs }, 'Implementer')
        && allowance(limits, { usage, byRole, repairs }, 'Reviewer'));
      nextRaise++;
    } else if (exceeded || tokenOverrun) {
      requireValid(last && (uncertain || run.phase === 'budget'));
    }
  }
  requireValid(nextRaise === raises.length && equal(limits, data.effectiveLimits));
  requireValid(equal(byRole, run.byRole) && equal(usage, run.usage) && timeMs === run.timeMs);
  checkPhase(run, byRole);
  return limits;
}

// Check each directory before looking up its children. ENOENT alone proves absence.
function directory(path) {
  const parent = dirname(path);
  if (parent !== path && !directory(parent)) return false;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  requireValid(stat.isDirectory());
  return true;
}

function read(file) {
  requireValid(lstatSync(file).isFile());
  return JSON.parse(readFileSync(file, 'utf8'));
}

function rows(value) {
  if (value === undefined) return [];
  requireValid(Array.isArray(value));
  return value;
}

// A source may appear in several fields of one session. A second session or
// progress point, even in a change outside the sample, defeats attribution.
function indexSources(index, ledger) {
  requireValid(Array.isArray(ledger.sessions));
  for (const session of ledger.sessions) {
    requireValid(record(session));
    const ids = new Set(rows(session.sourceIds));
    for (const source of rows(session.sources)) ids.add(source?.id);
    if (session.sourceTotals !== undefined) {
      requireValid(record(session.sourceTotals));
      for (const id of Object.keys(session.sourceTotals)) {
        ids.add(id);
        if (!text(session.sourceSessions?.[id])) index.legacy.add(id);
      }
    }
    for (const id of ids) {
      requireValid(text(id));
      if (index.sources.has(id)) index.disputed.add(id);
      index.sources.add(id);
    }
  }
  for (const point of rows(ledger.codexProgress)) {
    requireValid(text(point?.id));
    if (index.points.has(point.id)) index.disputed.add(point.id);
    index.points.set(point.id, { ledger, point });
    if (!text(point.sessionId)) index.legacy.add(point.id);
    else if (Object.hasOwn(point, 'legacyBase')) index.legacy.add(point.sessionId);
  }
  for (const event of rows(ledger.codexOverlaps)) {
    requireValid(record(event));
    index.disputed.add(event.id);
    index.overlaps.add(event.first);
    index.overlaps.add(event.second);
  }
}

function ledgerIndex(cwd) {
  const index = {
    files: new Map(), sources: new Set(), points: new Map(), legacy: new Set(),
    disputed: new Set(), overlaps: new Set(), complete: true, listed: true,
  };
  function scan(root, archive) {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (!archive && entry.name === 'archive') {
        requireValid(entry.isDirectory());
        scan(path, true);
        continue;
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const name = archive ? entry.name.replace(/^\d{4}-\d{2}-\d{2}-/, '') : entry.name;
      try {
        requireValid(entry.isDirectory());
        const file = join(path, 'metrics.json');
        if (!lstatSync(file, { throwIfNoEntry: false })) continue;
        const ledger = read(file);
        requireValid(record(ledger));
        if (ledger.change !== name) index.files.set(ledger.change, null);
        const ambiguous = index.files.has(name) || (archive && name === entry.name);
        index.files.set(name, ambiguous ? null : ledger);
        indexSources(index, ledger);
      } catch {
        index.files.set(name, null);
        index.complete = false;
      }
    }
  }
  try {
    const root = resolve(cwd, 'openspec/changes');
    if (directory(root)) scan(root, false);
  } catch {
    index.listed = false;
  }
  return index;
}

function confirmLedger(index, name, executors, tokens) {
  requireValid(index.listed && !index.overlaps.has(name));
  if (!index.files.has(name)) return 'missing';
  const ledger = index.files.get(name);
  requireValid(index.complete && roles.every(role => executors[role] === 'codex')
    && ledger?.version === 2 && ledger.change === name && ledger.pending == null && ledger.sessions.length > 0);
  let total = 0;
  for (const session of ledger.sessions) {
    const { sourceIds, sourceSessions, sourceTotals, sources } = session;
    const ended = Date.parse(session.endedAt);
    requireValid(session.platform === 'codex' && session.spendSource === 'adapter'
      && text(session.endedAt) && Number.isFinite(ended)
      && (session.startedAt === undefined || (text(session.startedAt) && Date.parse(session.startedAt) <= ended))
      && rows(session.byModel).every(model => model?.platform === 'codex')
      && Array.isArray(sourceIds) && sourceIds.length > 0
      && exact(sourceSessions, sourceIds) && exact(sourceTotals, sourceIds));
    const unmatched = new Set(sourceIds);
    requireValid(unmatched.size === sourceIds.length);
    if (sources !== undefined) {
      for (const source of rows(sources)) {
        requireValid(record(source) && unmatched.delete(source.id) && source.platform === 'codex'
          && source.sessionId === sourceSessions[source.id] && source.totalTokens === sourceTotals[source.id]);
      }
      requireValid(unmatched.size === 0);
    }
    let subtotal = 0;
    for (const id of sourceIds) {
      const sessionId = sourceSessions[id];
      const owner = index.points.get(id);
      requireValid(text(sessionId) && !index.legacy.has(sessionId) && !index.disputed.has(id)
        && owner?.ledger === ledger && owner.point.sessionId === sessionId
        && count(sourceTotals[id]) && owner.point.totalTokens === sourceTotals[id]);
      subtotal += sourceTotals[id];
    }
    requireValid(count(subtotal) && subtotal === session.totalTokens);
    total += subtotal;
  }
  requireValid(total === tokens && total === ledger.spend?.totalTokens);
  return 'confirmed';
}

function observation(root, name, workflow, tier, executors) {
  const snapshot = checkBudget(workflow);
  requireValid(workflow.phase === 'human-pr' && workflow.tier === tier && snapshot?.inputs.tier === tier
    && (workflow.triage === undefined || workflow.triage?.effective === tier)
    && workflow.reservation === undefined && workflow.success !== undefined
    && equal(snapshot.inputs.config.profile.executors, executors));
  requireValid(lstatSync(join(root, 'agents')).isDirectory());
  const agents = read(join(root, 'agents', name + '.json'));
  const verification = read(join(root, name + '.json'));
  const { digest, startedAt } = workflow.run;
  requireValid(agents.taskBudget?.raisedTokens === undefined && agents.taskBudget?.tokenRaises === undefined
    && agents.phase === 'verify' && agents.plan?.digest === digest && agents.plan.startedAt === startedAt
    && verification.digest === digest && verification.startedAt === startedAt
    && verification.attempts === workflow.success && verification.passed === true && verification.planDrift === false
    && (verification.retries === undefined || verification.retries === verification.attempts - 1)
    && Array.isArray(verification.checks) && verification.checks.some(check => check?.scope === 'full')
    && verification.checks.every(check => check?.status === 'PASS'));
  validateCharges(agents, snapshot);
  if (advisoryBudget(snapshot)) {
    requireValid(count(agents.usage.tokens) && agents.usage.tokens <= snapshot.calculation.limits.tokens
      && count(agents.timeMs) && agents.timeMs <= snapshot.calculation.limits.timeMs);
  }
  return { tokens: agents.usage.tokens, timeMs: agents.timeMs, repairs: agents.repairs, verify: workflow.attempts };
}

function scanHistory(cwd, current) {
  const root = resolve(cwd, '.agents/factory');
  const directoryPath = join(root, 'workflows');
  const scan = { cwd, root, candidates: new Map(), duplicates: new Set(), invalid: 0 };
  let files;
  try {
    if (!directory(directoryPath)) return scan;
    files = readdirSync(directoryPath);
  } catch {
    scan.invalid++;
    return scan;
  }
  const seen = new Set();
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const name = file.slice(0, -5);
    if (name === current || name === 'archive' || name.length > 100 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) continue;
    try {
      const workflow = read(join(directoryPath, file));
      const { digest, startedAt } = workflow.run;
      requireValid(text(digest) && count(startedAt));
      const key = JSON.stringify([digest, startedAt]);
      if (seen.has(key)) scan.duplicates.add(key);
      seen.add(key);
      scan.candidates.set(name, { workflow, key });
    } catch {
      scan.invalid++;
    }
  }
  return scan;
}

function checkCandidate(scan, name, tier, executors) {
  const candidate = scan.candidates.get(name);
  if (!candidate) return { status: 'ineligible' };
  const { workflow, key } = candidate;
  if (scan.duplicates.has(key)) return { status: 'duplicate' };
  let sample;
  try {
    tier ??= workflow.taskBudget.inputs.tier;
    executors ??= workflow.taskBudget.inputs.config.profile.executors;
    sample = observation(scan.root, name, workflow, tier, executors);
  } catch {
    return { status: 'ineligible' };
  }
  try {
    scan.index ??= ledgerIndex(scan.cwd);
    return { status: confirmLedger(scan.index, name, executors, sample.tokens), sample };
  } catch {
    return { status: 'unreliable' };
  }
}

export function budgetCheck(cwd, name) {
  const { status, sample } = checkCandidate(scanHistory(cwd), name);
  return { status, tokens: sample?.tokens ?? null, difference: status === 'confirmed' ? 0 : null };
}

function collectHistory(cwd, current, tier, executors) {
  const scan = scanHistory(cwd, current);
  const history = { accepted: 0, missing: 0, unreliable: 0, invalid: scan.invalid, duplicate: 0, maximum: null };
  for (const name of scan.candidates.keys()) {
    const { status, sample } = checkCandidate(scan, name, tier, executors);
    if (!sample) {
      history[status === 'ineligible' ? 'invalid' : status]++;
      continue;
    }
    if (status === 'missing') history.missing++;
    history.accepted++;
    history.maximum ??= {};
    for (const key of dimensions) history.maximum[key] = Math.max(history.maximum[key] ?? 0, sample[key]);
  }
  return history;
}
