import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';

const MAX_BYTES = 65536;
const MAX_CALLS = 64;
const ROLES = ['Architect', 'Implementer', 'Reviewer'];
const CALL_PHASES = ['uncertain', 'planning', 'review', 'Implementer', 'Reviewer', 'budget', 'blocked', 'planning-blocked', 'verify'];
const FINAL_PHASES = ['held', 'budget', 'review', 'verify', 'blocked', 'planning-blocked', 'uncertain', 'planning'];
const EXECUTORS = ['codex', 'adapter', 'claude', 'cursor', 'grok', 'grok-cursor'];
const METERS = ['tokens', 'costMicros'];
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const count = value => Number.isSafeInteger(value) && value >= 0;
const plain = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const closed = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));
const caps = value => closed(value, METERS) && Object.keys(value).length > 0
  && Object.values(value).every(amount => count(amount) && amount > 0);

function validLimits(limits) {
  if (!closed(limits, ['repairs', ...METERS, 'roles', 'reviewerReserve', 'initialCostMicros']) || !count(limits.repairs)) return false;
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
    && check.action === 'plan-check' && count(check.startedAt) && count(check.lastEventAt) && stamp(check.endedAt));
}

function validJournal(data) {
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
    start: guard((limits, label) => {
      const copy = JSON.parse(JSON.stringify(limits));
      if (typeof runId !== 'string' || !runId || runId.length > 128 || !validLimits(copy)) return;
      executor = EXECUTORS.includes(label) ? label : 'adapter';
      seq = 0;
      state = { version: 1, runId, limits: copy, calls: [], check: null, final: null };
      flush();
    }),
    callOpen: guard((role, phase, label = executor) => {
      if (!state || !ROLES.includes(role) || !CALL_PHASES.includes(phase)) return;
      const at = Date.now();
      state.calls.push({
        seq: ++seq, role, executor: EXECUTORS.includes(label) ? label : 'adapter',
        phase, action: 'waiting-result', startedAt: at, lastEventAt: at, endedAt: null,
        tokens: { in: null, out: null, total: null, state: 'pending' },
      });
      state.calls = state.calls.slice(-MAX_CALLS);
      flush();
      return seq;
    }),
    callClosed: guard(({ total, in: input, out, cached } = {}, id) => {
      const call = pending(id);
      if (!call) return;
      const at = Date.now();
      const reported = count(total);
      const split = reported && count(input) && count(out) && input + out === total;
      call.action = 'result-recorded';
      call.endedAt = call.lastEventAt = at;
      call.tokens = reported
        ? { in: split ? input : null, out: split ? out : null, total, state: 'reported',
          ...(split && count(cached) && cached <= input && { cached }) }
        : { in: null, out: null, total: null, state: 'absent' };
      flush();
    }),
    callUnknown: guard(id => {
      const call = pending(id);
      if (!call) return;
      call.action = 'result-unknown';
      call.endedAt = call.lastEventAt = Date.now();
      call.tokens = { in: null, out: null, total: null, state: 'unknown' };
      flush();
    }),
    checkOpen: guard(() => {
      if (!state) return;
      const at = Date.now();
      state.check = { action: 'plan-check', startedAt: at, lastEventAt: at, endedAt: null };
      flush();
    }),
    checkClosed: guard(() => {
      if (!state?.check || state.check.endedAt !== null) return;
      state.check.endedAt = state.check.lastEventAt = Date.now();
      flush();
    }),
    finish: guard(phase => {
      if (!state || !FINAL_PHASES.includes(phase)) return;
      state.final = { phase, at: Date.now() };
      flush();
    }),
  };
}

const unlimited = { cap: null, used: null, remaining: null, state: 'unlimited' };

function meterView(limits, run, role, key) {
  const globalCap = limits[key];
  const roleCap = limits.roles?.[role]?.[key];
  if (globalCap === undefined && roleCap === undefined) return { ...unlimited };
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
    repairs: { cap: limits.repairs, used, remaining: used === null ? null : Math.max(0, limits.repairs - used) },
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

function instant(ms) {
  try {
    return new Date(ms).toISOString();
  } catch {
    return 'unknown';
  }
}

function tokenText(tokens, proven) {
  if (tokens.state === 'pending') return proven ? 'awaiting data' : 'unknown (no live proof)';
  if (tokens.state === 'absent') return 'not reported by executor';
  if (tokens.state === 'unknown') return 'unknown (result not recorded)';
  if (tokens.in === null) return 'in not reported, out not reported, total ' + tokens.total;
  return tokens.in + '/' + tokens.out + '/' + tokens.total
    + (tokens.cached === undefined ? '' : ' (cached input: ' + tokens.cached + ')');
}

function budgetText(label, meter, pending) {
  if (meter.state === 'ok') return label + ': ' + meter.remaining + ' left' + (pending ? ' before this call (call spend pending)' : '');
  return label + ': ' + meter.state;
}

export function liveView({ live, run = null, call, now, name, taskBudget }) {
  const view = callView({ live, run, call, now, name, taskBudget });
  if (!taskBudget) return view;
  view.data.taskBudget = taskBudget;
  const head = 'Live ' + name + ': task budget ';
  if (taskBudget.state === 'unavailable') {
    view.lines.push(head + 'unavailable');
    return view;
  }
  const parts = ['tokens', 'timeMs', 'repairs', 'verify'].map(key => {
    const { cap, used, remaining } = taskBudget[key];
    return key + ': ' + (used ?? 'unknown') + '/' + cap + ' used, ' + (remaining ?? 'unknown') + ' left';
  });
  const state = taskBudget.state === 'pending' ? 'pending (before this call)' : taskBudget.state;
  if (taskBudget.mode === 'advisory') {
    parts.push('token/time target: advisory');
    if (taskBudget.exceeded.length) parts.push('target exceeded: ' + taskBudget.exceeded.join(', '));
  }
  if (taskBudget.usd?.codexEstimatedUsd != null) {
    const model = run?.codexEstimate?.model;
    parts.push('Codex token estimate' + (model ? ' (' + model + ')' : '') + ' $' + taskBudget.usd.codexEstimatedUsd);
  }
  view.lines.push(head + state + ' | ' + parts.join(' | '));
  return view;
}

function callView({ live, run, call, now, name, taskBudget }) {
  const head = 'Live ' + name + ': ';
  if (live?.state === 'absent') return { lines: [head + 'monitoring: no data'], data: { state: 'absent' } };
  if (live?.state !== 'ok') return { lines: [head + 'monitoring: unknown (journal unreadable)'], data: { state: 'unreadable' } };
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
    lines.push(head + 'no call recorded');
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
    const state = callOpen ? (proven ? 'running' : 'unknown (no live proof)') : 'finished';
    const durationText = unproven ? 'unknown (no live proof)' : (duration === null ? 'unknown' : span(duration));
    const lastText = unproven ? instant(entry.lastEventAt) + ' (stale)' : (since === null ? 'unknown' : span(since) + ' ago');
    const pending = entry.tokens.state === 'pending';
    const parts = [
      entry.role, 'executor: ' + entry.executor, 'phase: ' + entry.phase, 'action: ' + entry.action, 'state: ' + state,
      'duration: ' + durationText, 'last event: ' + lastText, 'tokens in/out/total: ' + tokenText(entry.tokens, proven),
      budgetText('budget tokens', budget.tokens, pending),
    ];
    if (budget.costMicros.state !== 'unlimited') parts.push(budgetText('budget cost', budget.costMicros, pending));
    if (budget.repairs.remaining !== null) parts.push('repairs left: ' + budget.repairs.remaining);
    lines.push(head + parts.join(' | '));
  }
  if (journal.check !== null) {
    lines.push(head + (checkOpen ? (proven ? 'plan-check running' : 'plan-check unknown (no live proof)') : 'plan-check finished'));
  }
  if (journal.final !== null) lines.push(head + 'final phase: ' + journal.final.phase);
  return {
    lines,
    data: {
      state: 'ok', running, call: callData, check: journal.check === null ? null : { ...journal.check },
      final: journal.final === null ? null : { ...journal.final }, budget,
    },
  };
}
