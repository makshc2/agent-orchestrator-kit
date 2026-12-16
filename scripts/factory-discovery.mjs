// Discovery is stricter than an explicit status request. Never choose another
// task just because an unreadable checkpoint might be inactive.
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { analysisConsent, normalizeLimits } from './factory-task-budget.mjs';
import { validateQuickCall } from './factory-phase-models.mjs';
import { validJournal } from './factory-live.mjs';
import { validateLanguage } from './factory-language.mjs';
import {
  AGENT_PHASES, effectivePhase, HOLD_KINDS, processInfo, reportFromSnapshot, validName, WORKFLOW_PHASES,
} from './factory-status.mjs';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const count = x => Number.isSafeInteger(x) && x >= 0;
function check(ok) {
  if (!ok) throw Error('Invalid local Factory state');
}

function scan(cwd, withLive) {
  const files = new Map();
  function inspect(path, directory) {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (!stat) {
      files.set(path, null);
      return false;
    }
    check(directory ? stat.isDirectory() : stat.isFile() && stat.size <= 1048576n);
    const identity = [stat.dev, stat.ino, stat.ctimeNs, stat.size];
    if (files.has(path)) check(isDeepStrictEqual(files.get(path), identity));
    files.set(path, identity);
    return stat;
  }
  const dir = path => inspect(path, true);
  const root = join(cwd, '.agents/factory');
  const tasks = new Map();
  const workflows = join(root, 'workflows');
  if (!dir(join(cwd, '.agents')) || !dir(root) || !dir(workflows)) return { files, tasks };
  const changes = join(cwd, 'openspec/changes');
  const hasChanges = dir(join(cwd, 'openspec')) && dir(changes);
  const archive = join(changes, 'archive');
  const archived = new Set();
  if (hasChanges && dir(archive)) {
    for (const entry of readdirSync(archive)) {
      const match = /^\d{4}-\d{2}-\d{2}-(.+)$/.exec(entry);
      if (match && dir(join(archive, entry))) archived.add(match[1]);
    }
  }
  function read(kind, file) {
    const folder = join(root, kind);
    const path = join(folder, file);
    if (!dir(folder)) return null;
    const stat = inspect(path, false);
    if (!stat) return null;
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(fd, { bigint: true });
      check(opened.dev === stat.dev && opened.ino === stat.ino && opened.size === stat.size);
      check(kind !== 'events' || stat.size <= 65536n);
      const bytes = Buffer.alloc(Number(stat.size));
      let offset = 0;
      while (offset < bytes.length) {
        const size = readSync(fd, bytes, offset, bytes.length - offset);
        check(size > 0);
        offset += size;
      }
      check(fstatSync(fd, { bigint: true }).ctimeNs === stat.ctimeNs);
      files.get(path).push(createHash('sha256').update(bytes).digest('hex'));
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      check(object(value));
      return value;
    } finally { closeSync(fd); }
  }
  for (const file of readdirSync(workflows).sort()) {
    if (!file.endsWith('.json')) continue;
    const name = file.slice(0, -5);
    check(validName(name));
    const workflow = read('workflows', file);
    check(workflow && typeof workflow.identity === 'string' && /^(ticket|description):\S/.test(workflow.identity)
      && ['Quick', 'Standard', 'Strict'].includes(workflow.tier)
      && count(workflow.attempts) && count(workflow.budget) && workflow.budget > 0
      && workflow.attempts <= workflow.budget && typeof workflow.reason === 'string'
      && (workflow.prompt === undefined || object(workflow.prompt))
      && typeof workflow.phase === 'string' && Object.hasOwn(WORKFLOW_PHASES, workflow.phase)
      && (workflow.phase !== 'quick' || workflow.tier === 'Quick')
      && (workflow.triage === undefined || object(workflow.triage)));
    if (workflow.prompt) {
      analysisConsent(workflow, normalizeLimits(workflow.prompt.limits ?? workflow.prompt));
      if (workflow.quickCall && workflow.prompt.phasePlan) validateQuickCall(workflow);
    }
    if (workflow.triage?.language !== undefined) validateLanguage(workflow.triage.language);
    const active = hasChanges && dir(join(changes, name));
    if (!active && archived.has(name)) continue;
    const agents = read('agents', file);
    const held = read('holds', file);
    const mark = read('running', file);
    const journal = withLive && read('events', file);
    check(!agents || (typeof agents.phase === 'string' && Object.hasOwn(AGENT_PHASES, agents.phase)));
    check(!held || HOLD_KINDS.includes(held.kind));
    check(!mark || (count(mark.pid) && mark.pid > 0 && typeof mark.host === 'string'
      && typeof mark.id === 'string' && typeof mark.command === 'string'
      && (mark.proc === undefined || typeof mark.proc === 'string')
      && (mark.done === undefined || mark.done === true)));
    check(!journal || validJournal(journal));
    check(!inspect(join(root, 'running', file + '.lock'), false));
    const { state: call, open, pid } = processInfo(mark);
    effectivePhase(cwd, name, workflow, agents);
    const found = { workflow, agents, hold: held?.kind ?? null, call, open, pid, obstacle: null };
    const report = reportFromSnapshot(name, found, mark?.command, {});
    check(report.workflow && report.taskBudget?.state !== 'unavailable' && (!workflow.quickCall || report.quickCall));
    const live = journal ? { state: 'ok', journal, record: mark && { id: mark.id, command: mark.command } }
      : { state: 'absent' };
    tasks.set(name, { report, call, live, mark, held });
  }
  return { files, tasks };
}

export function implicitStatus(cwd, renderLive) {
  try {
    const now = Date.now();
    const first = scan(cwd, Boolean(renderLive));
    const names = [...first.tasks.keys()].filter(name =>
      !['human-pr', 'exhausted'].includes(first.tasks.get(name).report.workflow.phase)).sort();
    let result;
    if (names.length === 1) {
      const name = names[0];
      const { report, call, live } = first.tasks.get(name);
      result = renderLive ? { ...report, live: renderLive(name, report, { live, call, now }).data } : report;
    } else {
      result = names.length ? { error: 'multiple-active-tasks', names } : { error: 'no-active-task' };
    }
    // Discard the whole answer on concurrent mutation, including a task
    // appearing while the live view was being rendered.
    check(isDeepStrictEqual(first, scan(cwd, Boolean(renderLive))));
    return result;
  } catch {
    return { error: 'state-unavailable' };
  }
}
