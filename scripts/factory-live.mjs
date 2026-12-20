import { projectionText } from './factory-projection.mjs';
import { UNLIMITED_COST_MICROS } from './factory-ceiling.mjs';
import { cliMessages } from './factory-cli-messages.mjs';
import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';

const MAX_BYTES = 65536;
const MAX_CALLS = 64;
const ROLES = ['Architect', 'Implementer', 'Reviewer'];
const CALL_PHASES = ['uncertain', 'planning', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
const FINAL_PHASES = ['human-pr', 'failed', 'exhausted', 'inspect', 'auth-blocked', 'held', 'budget', 'review', 'verify', 'blocked', 'planning-blocked', 'uncertain', 'planning'];
const EXECUTORS = ['codex', 'adapter', 'claude', 'cursor', 'grok', 'grok-cursor'];
const METERS = ['tokens', 'costMicros'];
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const count = value => Number.isSafeInteger(value) && value >= 0;
// A caller that knows when a call really ended may say so; anything that does not fit between the start and now is ignored.
const endTime = (call, endedAt) => {
  const now = Date.now();
  return count(endedAt) && endedAt >= call.startedAt && endedAt <= now ? endedAt : now;
};
const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const closed = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));
const caps = value => closed(value, METERS) && Object.keys(value).length > 0
  && Object.values(value).every(amount => count(amount) && amount > 0);

function validLimits(limits) {
  // A budget-only task has no repair limit: its repairs are null.
  // A budget-only task has no repair or verification limit: they are null.
  if (!closed(limits, ['repairs', 'verify', ...METERS, 'roles', 'reviewerReserve', 'initialCostMicros'])
      || (limits.repairs !== null && !count(limits.repairs)) || (limits.verify !== undefined && limits.verify !== null)) return false;
  if (limits.initialCostMicros !== undefined && !(count(limits.initialCostMicros) && limits.initialCostMicros > 0
      && limits.initialCostMicros <= limits.costMicros)) return false;
  if (METERS.some(key => limits[key] !== undefined && !(count(limits[key]) && limits[key] > 0))) return false;
  if (limits.roles !== undefined
      && !(closed(limits.roles, ROLES) && Object.values(limits.roles).every(caps))) return false;
  return limits.reviewerReserve === undefined || caps(limits.reviewerReserve);
}

export function executorLabel(adapterPath) {
  return typeof adapterPath === 'string' && basename(adapterPath, '.mjs') === 'factory-codex-adapter' ? 'codex' : 'adapter';
}

function writable(cwd, name) {
  const dirs = ['.agents', '.agents/factory', '.agents/factory/events'].map(path => join(cwd, path));
  if (dirs.some(dir => {
    const info = lstatSync(dir, { throwIfNoEntry: false });
    return info !== undefined && !info.isDirectory();
  })) return false;
  const file = lstatSync(join(dirs[2], name + '.json'), { throwIfNoEntry: false });
  return file === undefined || file.isFile();
}

function persist(cwd, name, state) {
  try {
    const body = JSON.stringify(state) + '\n';
    if (Buffer.byteLength(body) > MAX_BYTES || !writable(cwd, name)) return;
    const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = constants;
    if (!O_DIRECTORY || !O_NOFOLLOW) return;
    const dir = join(cwd, '.agents/factory/events');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fd = openSync(dir, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      const privateMode = () => (fstatSync(fd).mode & 0o7777) === 0o700;
      if (!privateMode()) {
        fchmodSync(fd, 0o700);
        if (!privateMode()) return;
      }
    } finally {
      closeSync(fd);
    }
    const file = join(dir, name + '.json');
    const temp = file + '.' + randomUUID();
    try {
      writeFileSync(temp, body, { mode: 0o600, flag: 'wx' });
      renameSync(temp, file);
    } catch {
      rmSync(temp, { force: true });
    }
  } catch {
    return;
  }
}

const exact = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

function validTokens(tokens) {
  const keys = ['in', 'out', 'total', 'state'];
  if (plain(tokens) && Object.hasOwn(tokens, 'cached')) {
    if (tokens.state !== 'reported' || !count(tokens.in) || !count(tokens.cached) || tokens.cached > tokens.in) return false;
    keys.push('cached');
  }
  if (!exact(tokens, keys)) return false;
  if (!['pending', 'reported', 'absent', 'unknown'].includes(tokens.state)) return false;
  if (tokens.state !== 'reported') return [tokens.in, tokens.out, tokens.total].every(value => value === null);
  if (!count(tokens.total)) return false;
  if (tokens.in === null && tokens.out === null) return true;
  return count(tokens.in) && count(tokens.out) && tokens.in + tokens.out === tokens.total;
}

const stamp = value => value === null || count(value);

function validCall(entry) {
  return exact(entry, ['seq', 'role', 'executor', 'phase', 'action', 'startedAt', 'lastEventAt', 'endedAt', 'tokens'])
    && count(entry.seq) && entry.seq > 0 && ROLES.includes(entry.role) && EXECUTORS.includes(entry.executor)
    && CALL_PHASES.includes(entry.phase) && ['waiting-result', 'result-recorded', 'result-unknown'].includes(entry.action)
    && count(entry.startedAt) && count(entry.lastEventAt) && stamp(entry.endedAt) && validTokens(entry.tokens);
}

function validCheck(check) {
  return check === null || (exact(check, ['action', 'startedAt', 'lastEventAt', 'endedAt'])
    && ['plan-check', 'project-check', 'verify'].includes(check.action) && count(check.startedAt) && count(check.lastEventAt) && stamp(check.endedAt));
}

export function validJournal(data) {
  return exact(data, ['version', 'runId', 'limits', 'calls', 'check', 'final'])
    && data.version === 1 && typeof data.runId === 'string' && data.runId.length > 0 && data.runId.length <= 128
    && validLimits(data.limits) && Array.isArray(data.calls) && data.calls.length <= MAX_CALLS && data.calls.every(validCall)
    && validCheck(data.check)
    && (data.final === null || (exact(data.final, ['phase', 'at']) && FINAL_PHASES.includes(data.final.phase) && count(data.final.at)));
}

function locate(cwd, dirs, file) {
  let current = cwd;
  for (const part of dirs) {
    current = join(current, part);
    const info = lstatSync(current, { throwIfNoEntry: false });
    if (info === undefined) return null;
    if (!info.isDirectory()) return false;
  }
  const path = join(current, file);
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info === undefined) return null;
  return info.isFile() && info.size <= MAX_BYTES ? path : false;
}

function readRecord(cwd, name) {
  try {
    const path = locate(cwd, ['.agents', 'factory', 'running'], name + '.json');
    if (!path) return null;
    const mark = JSON.parse(readFileSync(path, 'utf8'));
    return plain(mark) && typeof mark.id === 'string' && typeof mark.command === 'string'
      ? { id: mark.id, command: mark.command } : null;
  } catch {
    return null;
  }
}

export function readLive(cwd, name) {
  try {
    if (typeof name !== 'string' || !NAME.test(name) || name.length > 100) return { state: 'absent' };
    const path = locate(cwd, ['.agents', 'factory', 'events'], name + '.json');
    if (path === null) return { state: 'absent' };
    if (path === false) return { state: 'unreadable' };
    const raw = readFileSync(path, 'utf8');
    if (Buffer.byteLength(raw) > MAX_BYTES) return { state: 'unreadable' };
    const journal = JSON.parse(raw);
    if (!validJournal(journal)) return { state: 'unreadable' };
    return { state: 'ok', journal, record: readRecord(cwd, name) };
  } catch {
    return { state: 'unreadable' };
  }
}

export function openJournal(cwd, name, runId) {
  let state = null;
  let executor = 'adapter';
  let seq = 0;
  let observer;
  let language;
  let stage = 'planning';
  let attempt = 1;
  let retry = false;
  let projection;
  const send = parts => {
    try {
      observer(parts.filter(Boolean).join(' | '));
    } catch {
      observer = null;
    }
  };
  const emit = (status, role) => {
    if (!observer) return;
    const m = cliMessages[language];
    send([m.live, m[stage], role, retry && m.retry, m.attempt + ' ' + attempt, m[status]]);
  };
  const flush = () => persist(cwd, name, state);
  const guard = action => (...args) => {
    try {
      if (!NAME.test(name) || name.length > 100) return;
      return action(...args);
    } catch {
      return;
    }
  };
  const pending = id => {
    const call = id === undefined ? state?.calls.at(-1) : state?.calls.find(item => item.seq === id);
    return call?.endedAt === null ? call : null;
  };

  return {
    observe: guard((callback, locale) => {
      observer = callback;
      language = locale;
    }),
    projection: guard(value => {
      if (!observer || !state || !value) return;
      const text = projectionText(value, language);
      if (text !== projection) send([cliMessages[language].live, text]);
      projection = text;
    }),
    start: guard((limits, label) => {
      const copy = JSON.parse(JSON.stringify(limits));
      if (typeof runId !== 'string' || !runId || runId.length > 128 || !validLimits(copy)) return;
      executor = EXECUTORS.includes(label) ? label : 'adapter';
      seq = 0;
      state = { version: 1, runId, limits: copy, calls: [], check: null, final: null };
      flush();
    }),
    callOpen: guard((role, phase, label = executor, { attempt: number = 1, spec, repair } = {}) => {
      if (!state || !ROLES.includes(role) || !CALL_PHASES.includes(phase)) return;
      const at = Date.now();
      state.calls.push({
        seq: ++seq, role, executor: EXECUTORS.includes(label) ? label : 'adapter',
        phase, action: 'waiting-result', startedAt: at, lastEventAt: at, endedAt: null,
        tokens: { in: null, out: null, total: null, state: 'pending' },
      });
      state.calls = state.calls.slice(-MAX_CALLS);
      flush();
      stage = role === 'Architect' ? 'planning' : role === 'Implementer' ? 'implementation' : spec ? 'planReview' : 'codeReview';
      attempt = count(number) && number > 0 ? number : 1;
      retry = role === 'Architect' ? repair === true : attempt > 1;
      emit('running', role);
      return seq;
    }),
    callClosed: guard(({ total, in: input, out, cached } = {}, id, endedAt) => {
      const call = pending(id);
      if (!call) return;
      const at = endTime(call, endedAt);
      const reported = count(total);
      const split = reported && count(input) && count(out) && input + out === total;
      call.action = 'result-recorded';
      call.endedAt = call.lastEventAt = at;
      call.tokens = reported
        ? { in: split ? input : null, out: split ? out : null, total, state: 'reported',
          ...(split && count(cached) && cached <= input && { cached }) }
        : { in: null, out: null, total: null, state: 'absent' };
      flush();
      emit('finished', call.role);
    }),
    callUnknown: guard((id, endedAt) => {
      const call = pending(id);
      if (!call) return;
      call.action = 'result-unknown';
      call.endedAt = call.lastEventAt = endTime(call, endedAt);
      call.tokens = { in: null, out: null, total: null, state: 'unknown' };
      flush();
      emit('unrecorded', call.role);
    }),
    // One progress line per spend threshold of an unlimited task. It never stops or pauses anything.
    spendNotice: guard(usd => {
      if (!observer || ![25, 50, 100].includes(usd)) return;
      const m = cliMessages[language];
      send([m.live, m.spendNotice.replace('{0}', usd)]);
    }),
    checkOpen: guard((action = 'plan-check', number = attempt) => {
      if (!state) return;
      const at = Date.now();
      state.check = { action, startedAt: at, lastEventAt: at, endedAt: null };
      flush();
      stage = action === 'verify' ? 'verification' : 'check';
      attempt = count(number) && number > 0 ? number : 1;
      retry = attempt > 1;
      emit('running');
    }),
    checkClosed: guard(() => {
      if (!state?.check || state.check.endedAt !== null) return;
      state.check.endedAt = state.check.lastEventAt = Date.now();
      flush();
      emit('finished');
    }),
    finish: guard(phase => {
      if (!state || !FINAL_PHASES.includes(phase)) return;
      state.final = { phase, at: Date.now() };
      flush();
      stage = 'final';
      retry = false;
      emit(phase === 'human-pr' ? 'finished' : phase === 'held' ? 'paused' : 'failure');
    }),
  };
}

const unlimited = { cap: null, used: null, remaining: null, state: 'unlimited' };

function meterView(limits, run, role, key) {
  const globalCap = limits[key];
  const roleCap = limits.roles?.[role]?.[key];
  if (globalCap === undefined && roleCap === undefined) return { ...unlimited };
  // An unlimited USD ceiling shows what was spent, never the sentinel cap.
  if (key === 'costMicros' && globalCap === UNLIMITED_COST_MICROS && roleCap === undefined) {
    return { ...unlimited, used: count(run?.usage?.costMicros) ? run.usage.costMicros : null };
  }
  const unknown = { cap: globalCap ?? roleCap, used: null, remaining: null, state: 'unknown' };
  let balance = Infinity;
  let shown = null;
  if (globalCap !== undefined) {
    const used = run?.usage?.[key];
    if (!count(used)) return unknown;
    balance = globalCap - used;
    shown = { cap: globalCap, used };
    const reserve = limits.reviewerReserve?.[key];
    if (role !== 'Reviewer' && reserve) balance -= Math.max(0, reserve - (run.byRole?.Reviewer?.[key] ?? 0));
  }
  if (roleCap !== undefined) {
    const used = run?.byRole?.[role]?.[key];
    if (!count(used)) return unknown;
    if (shown === null || roleCap - used < balance) {
      balance = roleCap - used;
      shown = { cap: roleCap, used };
    }
  }
  return { ...shown, remaining: Math.max(0, balance), state: balance <= 0 ? 'exhausted' : 'ok' };
}

export function budgetView(limits, run, role) {
  const state = plain(run) ? run : null;
  const used = count(state?.repairs) ? state.repairs : null;
  return {
    tokens: meterView(limits, state, role, 'tokens'),
    costMicros: meterView(limits, state, role, 'costMicros'),
    repairs: limits.repairs === null ? { cap: null, used, remaining: null }
      : { cap: limits.repairs, used, remaining: used === null ? null : Math.max(0, limits.repairs - used) },
    ...(limits.verify === null && { verify: { cap: null, used: null, remaining: null } }),
  };
}

function span(ms) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours) return hours + 'h' + String(minutes).padStart(2, '0') + 'm' + String(rest).padStart(2, '0') + 's';
  return minutes ? minutes + 'm' + rest + 's' : rest + 's';
}

function instant(ms, m) {
  try {
    return new Date(ms).toISOString();
  } catch {
    return m.na;
  }
}

function tokenText(tokens, proven, m) {
  if (tokens.state === 'pending') return proven ? m.waiting : m.unproven;
  if (tokens.state === 'absent') return m.unreported;
  if (tokens.state === 'unknown') return m.unrecorded;
  if (tokens.in === null) return m.total + ' ' + tokens.total;
  return tokens.in + '/' + tokens.out + '/' + tokens.total
    + (tokens.cached === undefined ? '' : ' (' + m.cached + ': ' + tokens.cached + ')');
}

function budgetText(label, meter, pending, m) {
  if (meter.state === 'ok') return label + ': ' + meter.remaining + ' ' + m.left + (pending ? ' ' + m.before : '');
  return label + ': ' + meter.state;
}

const amount = (micros, m) => micros === null ? m.na : '$' + (micros / 1e6).toFixed(6);

// Only the checked status projection carries model details. The event journal
// remains independent of phase selection, and Quick has no journal at all.
export function codexLines(estimate, language = 'en') {
  const m = cliMessages[language];
  return (estimate?.phases ?? []).map(row => [
    'Codex ' + row.phase + ' (' + row.role + ')', row.model + (row.fallback ? ' (' + m.fallback + ')' : ''),
    m.reasoning + ': ' + row.effort, row.reason, m.forecast + ': ' + amount(row.forecastMicros, m),
    m.calls + ': ' + row.calls + (row.occurrences === null ? '' : '/' + row.occurrences),
    m.estimate + ': ' + row.state + (row.estimatedMicros === null ? '' : ' ' + amount(row.estimatedMicros, m)),
  ].join(' | '));
}

export function liveView({ live, run = null, call, now, name, taskBudget, codexEstimate, language = 'en' }) {
  const m = cliMessages[language];
  const view = callView({ live, run, call, now, name, taskBudget, m });
  if (codexEstimate?.phases) {
    view.data.codexEstimate = codexEstimate;
    for (const line of codexLines(codexEstimate, language)) view.lines.push(m.live + ' ' + name + ': ' + line);
  }
  if (!taskBudget) return view;
  view.data.taskBudget = taskBudget;
  const head = m.live + ' ' + name + ': ' + m.budget + ' ';
  if (taskBudget.state === 'unavailable') {
    view.lines.push(head + m.unavailable);
    return view;
  }
  const parts = ['tokens', 'timeMs', 'repairs', ...(taskBudget.completions ? ['completions'] : []), 'verify'].map(key => {
    const { cap, used, remaining } = taskBudget[key];
    // A meter without a cap (budget-only repairs) shows only what was used.
    if (cap === null) return key + ': ' + (used ?? m.na) + ' ' + m.used;
    return key + ': ' + (used ?? m.na) + '/' + cap + ' ' + m.used + ', ' + (remaining ?? m.na) + ' ' + m.left;
  });
  const state = taskBudget.state === 'pending' ? m.pending : taskBudget.state;
  if (taskBudget.mode === 'advisory') {
    parts.push(m.advisory);
    if (taskBudget.exceeded.length) parts.push(m.exceeded + ': ' + taskBudget.exceeded.join(', '));
  }
  if (taskBudget.usd?.codexEstimatedUsd != null) {
    const model = codexEstimate?.model;
    parts.push(m.codex + (model ? ' (' + model + ')' : '') + ' $' + taskBudget.usd.codexEstimatedUsd);
  }
  view.lines.push(head + state + ' | ' + parts.join(' | '));
  return view;
}

function callView({ live, run, call, now, name, taskBudget, m }) {
  const head = m.live + ' ' + name + ': ';
  if (live?.state === 'absent') return { lines: [head + m.absent], data: { state: 'absent' } };
  if (live?.state !== 'ok') return { lines: [head + m.unreadable], data: { state: 'unreadable' } };
  const { journal, record } = live;
  const entry = journal.calls.at(-1) ?? null;
  const callOpen = entry !== null && entry.endedAt === null;
  const checkOpen = journal.check !== null && journal.check.endedAt === null;
  const current = event => event.startedAt <= now && event.lastEventAt <= now;
  const proven = Boolean(record) && record.id === journal.runId && record.command === 'run' && call === 'alive'
    && (!callOpen || current(entry)) && (!checkOpen || current(journal.check));
  const running = callOpen || checkOpen ? (proven ? true : 'unknown') : false;
  const role = entry?.role ?? null;
  const limits = taskBudget && run?.limits ? run.limits : journal.limits;
  const budget = budgetView(limits, taskBudget?.state === 'unknown' ? null : run, role);
  const lines = [];
  let callData = null;
  if (entry === null) {
    lines.push(head + m.noCall);
  } else {
    const duration = callOpen
      ? (proven ? now - entry.startedAt : null)
      : (entry.endedAt >= entry.startedAt ? entry.endedAt - entry.startedAt : null);
    const since = callOpen && !proven ? null : (now >= entry.lastEventAt ? now - entry.lastEventAt : null);
    callData = {
      role: entry.role, executor: entry.executor, phase: entry.phase, action: entry.action,
      startedAt: entry.startedAt, lastEventAt: entry.lastEventAt, endedAt: entry.endedAt,
      durationMs: duration, sinceLastEventMs: since, tokens: { ...entry.tokens },
    };
    const unproven = callOpen && !proven;
    const state = callOpen ? (proven ? m.running : m.unproven) : m.finished;
    const durationText = unproven ? m.unproven : (duration === null ? m.na : span(duration));
    const lastText = unproven ? instant(entry.lastEventAt, m) + ' (' + m.stale + ')' : (since === null ? m.na : m.ago.replace('{0}', span(since)));
    const pending = entry.tokens.state === 'pending';
    const parts = [
      entry.role, m.executor + ': ' + entry.executor, m.phase + ': ' + entry.phase, m.action + ': ' + entry.action, m.state + ': ' + state,
      m.duration + ': ' + durationText, m.last + ': ' + lastText, m.tokens + ': ' + tokenText(entry.tokens, proven, m),
      budgetText(m.tokenBudget, budget.tokens, pending, m),
    ];
    if (budget.costMicros.state !== 'unlimited') parts.push(budgetText(m.cost, budget.costMicros, pending, m));
    if (budget.repairs.remaining !== null) parts.push(m.repairs + ': ' + budget.repairs.remaining);
    lines.push(head + parts.join(' | '));
  }
  if (journal.check !== null) {
    lines.push(head + journal.check.action + ' ' + (checkOpen ? (proven ? m.running : m.unproven) : m.finished));
  }
  if (journal.final !== null) lines.push(head + m.final + ': ' + journal.final.phase);
  return {
    lines,
    data: {
      state: 'ok', running, call: callData, check: journal.check === null ? null : { ...journal.check },
      final: journal.final === null ? null : { ...journal.final }, budget,
    },
  };
}
