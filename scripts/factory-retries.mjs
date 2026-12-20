// The original plan and its charges stay immutable. A retry uses its approved
// fix/re-review model and price. Only the allowed number of calls changes.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { validDiagnostic } from '../bin/hooks/workflow/check-diagnostics.js';
import { checkOutput } from '../bin/hooks/workflow/learning-proof.js';
import { spawnTimed } from './factory-timeout.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');
function check(ok) {
  if (!ok) throw Error('Invalid Factory retry policy');
}

function validateCommands(commands) {
  check(Array.isArray(commands) && commands.length <= 12);
  for (const argv of commands) {
    check(Array.isArray(argv) && argv.length >= 2 && argv.length <= 32
      && ['node', 'npm', 'yarn', 'pnpm', 'bun'].includes(argv[0])
      && argv.every(s => typeof s === 'string' && /^[a-zA-Z0-9_.:/=@+-]{1,200}$/.test(s)));
  }
}

// A count that stays a safe integer when a small number is added. A budget-only task has no count limit: its
// repairs, completions, plan repairs and reviews go on while the ceiling holds and each round makes progress.
export const UNBOUNDED = 2 ** 52;
export const isBudgetOnly = run => run?.automation?.budgetOnly === true;
export const isUnbounded = n => n === UNBOUNDED;

export function retryPolicy(cwd, fixed, name, budgetOnly = false) {
  // Never execute shell fragments from model-generated tasks or reviews.
  const path = join(cwd, '.agents/factory-checks.json');
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat) check(stat.isFile() && stat.size <= 16384);
  const config = stat ? JSON.parse(readFileSync(path, 'utf8')) : [];
  check(config && typeof config === 'object');
  const checks = Array.isArray(config) ? config : Object.hasOwn(config, name) ? config[name] : [];
  validateCommands(checks);
  if (budgetOnly) return { budgetOnly: true, checks };
  return { maxRepairs: fixed ?? 10, completions: fixed === 0 ? 0 : 2, checks };
}

export function validatePolicy(policy, initial) {
  check(policy && Number.isSafeInteger(initial) && initial >= 0 && initial <= 10);
  if (policy.budgetOnly !== undefined) {
    validateCommands(policy.checks);
    return check(equal(policy, { budgetOnly: true, checks: policy.checks }));
  }
  check(policy.maxRepairs === initial || (initial > 0 && policy.maxRepairs === 10));
  validateCommands(policy.checks);
  check(equal(policy, { maxRepairs: policy.maxRepairs, completions: initial ? 2 : 0, checks: policy.checks }));
}

// 'repairs' in v1 checkpoints numbers all extra implementation rounds.
// Separate counters are derived from recorded skipped reviews.
export function retryCounts(run, limits) {
  const policy = run.automation;
  if (!policy) return { repairs: run.repairs, maxRepairs: limits.repairs, completions: 0, maxCompletions: 0 };
  validatePolicy(policy, limits.repairs);
  const skipped = run.unreviewed ?? [];
  check(Array.isArray(skipped));
  const failed = run.failedChecks ?? [];
  check(Array.isArray(failed) && failed.every((n, i) => skipped.includes(n) && n > (failed[i - 1] ?? 0)));
  const completions = skipped.length - failed.length;
  const repairs = run.repairs - completions;
  if (policy.budgetOnly) {
    check(repairs >= 0);
    return { repairs, completions, maxRepairs: UNBOUNDED, maxCompletions: UNBOUNDED };
  }
  check(completions <= policy.completions && repairs >= 0 && repairs <= policy.maxRepairs);
  return { repairs, completions, maxRepairs: policy.maxRepairs, maxCompletions: policy.completions };
}

// Consecutive matching failures are counted independently for project checks and full verification.
export const STALL_THRESHOLD = 3;

// A code review whose reply could not be used is charged, recorded here (the implementation round, once per call)
// and asked again. Such a call is not a review round: every count that compares reviews with implementations
// leaves it out. At most 3 per round and 6 per task, only in the automatic cycle without a Codex phase schedule.
// A budget-only task also records here the approved review that a verification stall withdrew when the code was then
// changed by hand, also under a Codex phase schedule, so that the round can be reviewed again.
export const MAX_REVIEW_FAILURES = 6;
// A budget-only task has neither limit: each manual continuation asks once more, as one new paid attempt.
export function reviewFailures(run) {
  const failed = run.reviewFailures ?? [];
  const capped = !isBudgetOnly(run);
  check(Array.isArray(failed) && (!capped || failed.length <= MAX_REVIEW_FAILURES)
    && (failed.length === 0 || (Array.isArray(run.specRounds) && (!capped || !Object.hasOwn(run, 'phasePlan'))))
    && failed.every((n, j) => Number.isSafeInteger(n) && n >= 1 && n >= (failed[j - 1] ?? 1)
      && n <= run.byRole.Implementer.attempts && (!capped || failed.filter(m => m === n).length <= 3)));
  return failed;
}

// A plan goes back to the Architect when its local check fails or its independent review asks for changes. The
// automatic cycle allows up to 6 such repairs, each followed by a fresh check and review, as long as the ceiling holds.
// The forecast still prices the 2 a plan usually needs. A direct run keeps 2.
export const PLANNING_REPAIRS = 6;
export function maxPlanningRepairs(run) {
  // A budget-only task has no count: the plan guard stops an Architect repair that leaves the plan unchanged.
  if (isBudgetOnly(run)) return UNBOUNDED;
  return run?.automation ? PLANNING_REPAIRS : 2;
}

export function maxRounds(run, limits) {
  const counts = retryCounts(run, limits);
  return isBudgetOnly(run) ? UNBOUNDED : counts.maxRepairs + counts.maxCompletions;
}

export function retryPlan(run) {
  const plan = run.phasePlan;
  if (!plan || !run.automation) return plan;
  if (isBudgetOnly(run)) {
    return { ...plan, rows: plan.rows.map(row => ['fix', 're-review', 'correction', 'spec-re-review'].includes(row.phase)
      ? { ...row, occurrences: UNBOUNDED } : row) };
  }
  const max = maxRounds(run, plan);
  return { ...plan, rows: plan.rows.map(row => row.phase === 'fix' ? { ...row, occurrences: max }
    : row.phase === 're-review' ? { ...row, occurrences: run.automation.maxRepairs }
      : ['correction', 'spec-re-review'].includes(row.phase) ? { ...row, occurrences: PLANNING_REPAIRS } : row) };
}

// Use actual charges where available. Reserve enough for an independent
// review too. This is a forecast. Accounting still checks every real reply.
// A budget-only task is never stopped here: it pauses before its next call (pauseFor in factory-ceiling.mjs).
export function affordable(run, limits) {
  if (!run.automation || isBudgetOnly(run)) return true;
  if (!Number.isSafeInteger(run.usage.costMicros)) return false;
  const amounts = ['Implementer', 'Reviewer'].map(role => {
    const last = run.taskBudget.charges.findLast(c => c.role === role);
    const phase = role === 'Implementer' ? 'fix' : 're-review';
    const price = run.phasePlan?.rows.find(row => row.phase === phase)?.forecastMicros;
    return Math.max(last?.costMicros ?? 0, price ?? 0);
  });
  const remaining = limits.costMicros - run.usage.costMicros;
  return remaining > 0 && amounts[0] + amounts[1] <= remaining;
}

export function remember(run, kind, summary, code) {
  const history = run.reviewHistory ??= [];
  history.push({ kind, summary, ...(code && { code }), after: run.taskBudget.charges.length });
}

// Drain even oversized reports without retaining a transcript or killing the
// check on spawnSync's buffer limit. The parent times out the whole group.
const self = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === self) {
  const [, , ordinal, command, ...args] = process.argv;
  validateCommands([[command, ...args]]);
  const output = checkOutput(process.cwd(), args);
  const child = spawn(command === 'node' ? process.execPath : command, args, { stdio: ['ignore', 'pipe', 'ignore'] });
  child.stdout.on('data', output.push);
  let error = false;
  child.on('error', () => { error = true; });
  child.on('close', (exitCode, signal) => {
    const { diagnostic } = output.finish({ exitCode: error ? null : exitCode, signal, error }, Number(ordinal));
    process.stdout.write(JSON.stringify(diagnostic));
  });
}

// Return evidence only to the private checkpoint and provider handoff.
// Avoid passing raw process output to the model or to public status.
export function projectChecks(cwd, policy, timeout, held) {
  const results = [];
  for (const [command, ...args] of policy.checks) {
    if (held()) return { held: true };
    const ordinal = results.length + 1;
    const result = spawnTimed(process.execPath, [self, String(ordinal), command, ...args], {
      cwd, timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1024,
    });
    let block;
    try {
      if (!result.error && result.status === 0) block = JSON.parse(result.stdout);
    } catch { /* A missing or damaged result leaves the check uncertain. */ }
    if (!validDiagnostic(cwd, block) || block.check !== ordinal) {
      block = { check: ordinal, exitCode: null, category: result.error?.code === 'ETIMEDOUT' ? 'timeout' : 'infrastructure',
        locations: [], omitted: null };
    }
    results.push(block);
    if (block.exitCode === null) return { uncertain: true, results };
    if (block.exitCode !== 0) return { failed: true, results };
  }
  return { results };
}

export function evidenceNote(results) {
  return 'Factory ran project checks locally. ' + results.map(r => 'Check ' + r.check + ' exit ' + r.exitCode).join(', ');
}

// Track pre-existing unstaged edits by content. Never exclude staged work,
// this change's OpenSpec files, symlinks, or files that have since changed.
const safePath = p => /^[a-zA-Z0-9_.@+/-]{1,240}$/.test(p)
  && !p.startsWith('/') && !p.split('/').some(part => !part || part === '..' || part === '.');

function workingHash(root, path) {
  let file = root;
  try {
    for (const part of path.split('/')) {
      file = join(file, part);
      if (lstatSync(file).isSymbolicLink()) return;
    }
    const stat = lstatSync(file);
    if (stat.isFile() && stat.size <= 8 * 1024 * 1024) return digest(readFileSync(file));
  } catch { /* A missing file cannot prove pre-existing work. */ }
}

function unstaged(cwd, name) {
  function paths(args) {
    const child = spawnTimed('git', args, {
      cwd, timeout: 10000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1024 * 1024,
    });
    if (child.status !== 0 || child.error) return null;
    return child.stdout.split('\0').filter(Boolean);
  }
  const staged = paths(['diff', '--cached', '--name-only', '--no-renames', '-z']);
  const dirty = paths(['ls-files', '-m', '-o', '--exclude-standard', '-z']);
  if (!dirty || !staged) return [];
  const index = new Set(staged);
  return dirty.filter(p => safePath(p) && !index.has(p) && !p.startsWith('.agents/factory/')
    && !p.startsWith('openspec/changes/' + name + '/')).slice(0, 256);
}

export function captureBaseline(cwd, name, backup) {
  const entries = [];
  for (const path of unstaged(cwd, name)) {
    // For a restored pilot accept only a byte-matched prior copy of setup
    // files or another change. No source or tests can be imported this way.
    if (backup && !path.startsWith('openspec/changes/')
        && !['.agents/orchestrator.yaml', '.agents/commands/factory-prompt.md',
          '.agents/factory-checks.json', 'AGENTS.md', '.gitignore'].includes(path)) continue;
    const hash = workingHash(cwd, path);
    if (hash && (!backup || workingHash(backup, path) === hash)) entries.push([path, hash]);
  }
  if (backup) check(entries.length);
  return entries;
}

export function reviewBoundary(cwd, name, baseline) {
  if (!baseline?.length) return '';
  const eligible = new Set(unstaged(cwd, name));
  const paths = baseline.filter(([path, hash]) => eligible.has(path) && workingHash(cwd, path) === hash)
    .map(([path]) => path);
  if (!paths.length) return '';
  const list = paths.join(', ');
  if (list.length > 1800) return '';
  return 'The submitted change consists of all staged, unstaged and new files EXCEPT the following verified unchanged pre-existing edits. '
    + 'These are outside the submitted change. Do not request their removal or reject this task for their presence. '
    + 'Review the remaining actual diff against the approved requirements. Excluded paths: ' + list;
}
