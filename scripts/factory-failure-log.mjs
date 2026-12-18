import { appendFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Why a Factory call failed, kept for the operator. The checkpoint holds only what resuming needs; this
// private, append-only file (mode 0600, under the ignored .agents/factory store) holds the reasons.
// A failure row can carry a short excerpt of the provider's own output, so the file is never shared or
// printed by Factory itself. Writing it must never change the outcome of a run.
const ROLES = ['Architect', 'Implementer', 'Reviewer', 'Quick'];
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const REASON = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_BYTES = 256 * 1024;
const whole = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const clean = (value, limit) => typeof value === 'string'
  ? value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) || undefined : undefined;

const location = (cwd, name) => {
  const base = join(cwd, '.agents/factory');
  const dir = join(base, 'failures');
  return { paths: [join(cwd, '.agents'), base, dir, join(dir, name + '.jsonl')], dir, file: join(dir, name + '.jsonl') };
};
const linked = paths => paths.some(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true);

export function logFailure(cwd, name, entry) {
  try {
    if (!NAME.test(name) || !entry) return;
    const { paths, dir, file } = location(cwd, name);
    if (linked(paths) || (lstatSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) return;
    const tools = Array.isArray(entry.deniedTools)
      ? entry.deniedTools.filter(tool => typeof tool === 'string' && /^[A-Za-z_]{1,32}$/.test(tool)).slice(0, 6) : [];
    const row = {
      at: new Date().toISOString(),
      role: ROLES.includes(entry.role) ? entry.role : undefined,
      slot: whole(entry.slot), attempt: whole(entry.attempt),
      reason: REASON.test(entry.reason) ? entry.reason : 'UNKNOWN',
      retry: typeof entry.retry === 'boolean' ? entry.retry : undefined,
      exitCode: Number.isSafeInteger(entry.exitCode) ? entry.exitCode : undefined,
      deniedTools: tools.length ? tools : undefined,
      tokens: whole(entry.tokens), costMicros: whole(entry.costMicros),
      phase: clean(entry.phase, 40), excerpt: clean(entry.excerpt, 1500), note: clean(entry.note, 200),
      paths: Array.isArray(entry.paths) ? entry.paths.map(path => clean(path, 200)).filter(Boolean).slice(0, 20) : undefined,
    };
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    appendFileSync(file, JSON.stringify(row) + '\n', { mode: 0o600 });
  } catch { /* A log write must never change the outcome of a run. */ }
}

// The last rows without their excerpts: safe to show in a status that an agent chat reads.
export function readFailures(cwd, name, limit = 5) {
  try {
    if (!NAME.test(name)) return [];
    const { paths, file } = location(cwd, name);
    if (linked(paths)) return [];
    const rows = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const { excerpt, ...row } = JSON.parse(line);
        if (typeof row.at === 'string' && REASON.test(row.reason)) rows.push(row);
      } catch { /* Skip a damaged line. */ }
    }
    return rows.slice(-limit);
  } catch { return []; }
}
