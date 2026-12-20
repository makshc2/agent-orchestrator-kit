import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANONICAL_ROLE_TOKENS } from './project-knowledge.js';
import { loadLearningInputs, scanLearning } from './learning.js';
import { makeObservation, observationsWithMark, updateLearningCache, validObservations } from './learning-store.js';
import { WORKFLOW_PHASES, markRunning, validName } from '../scripts/factory-status.mjs';
import { checkBudget, checkedAgents, validateCharges } from '../scripts/factory-task-budget.mjs';

const warning = 'Project learning unavailable. Check the private cache and project inputs.';
const prefix = 'LEARNING_V1 ';

// Keep the first accepted example for a change and pattern across all channels.
function record(cwd, observations) {
  if (!observations.length) return 0;
  return updateLearningCache(cwd, (cache) => {
    const seen = new Set(cache.observations.map((item) => item.ref));
    let count = 0;
    for (const item of observations) {
      if (seen.has(item.ref)) continue;
      seen.add(item.ref);
      cache.observations.push(item);
      count++;
    }
    return count;
  });
}

// The prefixed lines of a review as observations, and nothing written: a run holds them as candidates until the
// person answers at human review.
export function findingCandidates(name, summary) {
  if (typeof summary !== 'string' || summary.length > 4096) return [];
  const observations = [];
  for (const line of summary.split(/\r?\n/)) {
    if (!line.startsWith(prefix)) continue;
    const payload = line.slice(prefix.length);
    if (Buffer.byteLength(payload) > 4096) continue;
    let finding;
    try { finding = JSON.parse(payload); } catch { continue; }
    const observation = makeObservation(name, 'review', finding);
    if (observation) observations.push(observation);
  }
  return observations;
}

// Kept for legacy callers; Factory runs no longer write review findings to the cache.
export function collectReviewFindings(cwd, name, summary) {
  try {
    record(cwd, findingCandidates(name, summary));
    return true;
  } catch { return false; }
}

export function collectCheckFailures(cwd, name, cases, fingerprint) {
  try {
    const observations = [];
    for (const { check, path, line } of cases) {
      if (!Number.isSafeInteger(line) || line <= 0) continue;
      const observation = makeObservation(name, 'check', {
        topic: check, role: 'Implementer', path,
        rule: 'Recheck the regression covered by test case ' + check + ' before handing off this change.',
        example: 'Assertion failure in the test declared at line ' + line + '.',
        reason: 'The same test case failed in separate changes.',
        benefit: 'Catches a recurring regression before review.',
      }, { check, fingerprint });
      if (observation) observations.push(observation);
    }
    record(cwd, observations);
    return true;
  } catch { return false; }
}

// Workflow attempts spend the task budget. Run attempt numbers may differ
// after an interrupted verification or a reviewed plan change.
function validProgress({ phase, run, attempts, budget, reservation, success }) {
  if (phase === 'proposal') return run === undefined && reservation === undefined && success === undefined;
  if (typeof run?.digest !== 'string' || !/^[a-f0-9]{64}$/.test(run.digest)
      || !Number.isSafeInteger(run.startedAt) || run.startedAt < 1) return false;
  if (reservation !== undefined && (attempts === 0 || success !== undefined
      || !Number.isSafeInteger(reservation) || reservation < 0 || !Number.isSafeInteger(reservation + 1)
      || !['verifying', 'inspect', 'exhausted'].includes(phase))) return false;
  if (success !== undefined && (attempts === 0 || !Number.isSafeInteger(success) || success < 1
      || !['verified', 'human-pr', 'inspect'].includes(phase))) return false;
  if (phase === 'verifying') return reservation !== undefined;
  if (phase === 'verified' || phase === 'human-pr') return success !== undefined;
  if (phase === 'exhausted') return attempts === budget;
  if (phase === 'retry' || phase === 'failed') return attempts > 0;
  return true;
}

// A correction is a claim about a known task. It cannot authorize a decision.
function hasWorkflow(cwd, name) {
  return workflowState(cwd, name) !== null;
}

// The validated workflow state of a Standard or Strict change, or null.
function workflowState(cwd, name) {
  if (!validName(name)) return null;
  let dir = cwd;
  for (const part of ['.agents', 'factory', 'workflows']) {
    dir = join(dir, part);
    if (!lstatSync(dir).isDirectory()) return null;
  }
  const file = join(dir, name + '.json');
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) return null;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let state;
  try {
    const opened = fstatSync(fd);
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1 || opened.size !== stat.size) return null;
    state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd)));
  } finally { closeSync(fd); }
  if (!['Standard', 'Strict'].includes(state?.tier)
      || typeof state.identity !== 'string' || !/^(description|ticket):\s*\S/.test(state.identity)
      || typeof state.phase !== 'string' || !Object.hasOwn(WORKFLOW_PHASES, state.phase) || state.phase === 'quick'
      || !Number.isSafeInteger(state.budget) || state.budget < 1
      || !Number.isSafeInteger(state.attempts) || state.attempts < 0 || state.attempts > state.budget
      || (state.triage !== undefined && state.triage?.effective !== state.tier) || !validProgress(state)) return null;
  checkBudget(state);
  checkedAgents(cwd, name, state);
  return state;
}

// The person's answers to the learning questions of a finished task: two yes answers record a held candidate, any other
// answer drops it, and an unanswered one stays. A wrong input is refused whole and changes nothing. No draft is
// announced here: the next outer result or learning scan does that.
export function answerLearning(cwd, name, input) {
  const state = workflowState(cwd, name);
  if (state?.phase !== 'human-pr') throw Error('Invalid Factory change');
  const file = join(cwd, '.agents/factory/agents', name + '.json');
  const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  // Read and check everything before the lock, so that a refused input touches no file at all.
  function load() {
    const info = lstatSync(file);
    if (!info.isFile() || info.nlink !== 1) throw Error('Invalid checkpoint');
    const run = JSON.parse(readFileSync(file, 'utf8'));
    const held = run.learningCandidates ?? [];
    if (!Array.isArray(held) || !validObservations(held) || held.some(item => item.source !== name)) throw Error('Invalid checkpoint');
    const answers = input?.answers;
    const refs = new Set(held.map(item => item.ref));
    if (!exact(input, ['answers']) || !Array.isArray(answers) || new Set(answers.map(item => item?.ref)).size !== answers.length
        || !answers.every(item => exact(item, ['ref', 'add', 'recurs']) && refs.has(item.ref)
          && typeof item.add === 'boolean' && typeof item.recurs === 'boolean')) throw Error('Invalid answers');
    const given = new Map(answers.map(item => [item.ref, item]));
    return { info, run, answers, kept: held.filter(item => given.get(item.ref)?.add === true && given.get(item.ref)?.recurs === true),
      pending: held.filter(item => !given.has(item.ref)) };
  }
  const checked = load();
  const outcome = ({ answers, kept, pending }) => ({ change: name, recorded: kept.length, dropped: answers.length - kept.length, pending: pending.length });
  if (!checked.answers.length) return outcome(checked);
  // The task lock keeps every run away from the checkpoint while it is rewritten.
  const close = markRunning(cwd, name, 'learning');
  try {
    const now = load();
    // The cache first: a rewrite that fails leaves the candidates held, and the same answer records nothing twice.
    record(cwd, now.kept);
    const next = { ...now.run };
    if (now.pending.length) next.learningCandidates = now.pending;
    else delete next.learningCandidates;
    if (state.taskBudget) validateCharges(next, state.taskBudget);
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(next) + '\n', { mode: now.info.mode & 0o777, flag: 'wx' });
    renameSync(temp, file);
    return outcome(now);
  } finally {
    close();
  }
}

export function recordCorrection(cwd, name, finding) {
  if (!hasWorkflow(cwd, name)) throw Error('Invalid Factory change');
  const observation = makeObservation(name, 'correction', finding);
  if (!observation) throw Error('Invalid correction');
  const recorded = record(cwd, [observation]) === 1;
  return withLearning(cwd, { change: name, recorded, duplicate: !recorded });
}

function drafts(cwd, evidence) {
  const inputs = loadLearningInputs(cwd, CANONICAL_ROLE_TOKENS, { evidence });
  if (inputs.error) throw Error(warning);
  return scanLearning(inputs.incidents, inputs.knowledge);
}

// Only the outward-facing result consumes a notification. Read-only inspection
// and nested calls must not hide a suggestion from the operator.
export function withLearning(cwd, result, recordingFailed = false) {
  if (result.tier === 'Quick') return result;
  if (recordingFailed) return { ...result, learningWarning: warning };
  try {
    // Avoid creating a cache or lock in projects with no eligible evidence.
    if (!drafts(cwd).length) return result;
    const selected = updateLearningCache(cwd, (cache) => {
      const choose = observations => drafts(cwd, { version: 1, observations })
        .find(({ draft }) => !cache.announced.includes(draft.digest));
      let next = choose(cache.observations);
      if (!next) return;
      const retained = observationsWithMark(cache, next.draft.digest);
      if (retained.length !== cache.observations.length) next = choose(retained);
      if (next) cache.announced.push(next.draft.digest);
      return next;
    });
    if (!selected) return result;
    return { ...result, learningSuggestion: { mode: 'draft-only', decisionStatus: 'unchecked', ...selected } };
  } catch { return { ...result, learningWarning: warning }; }
}

export function formatLearningDraft({ draft, comparison }) {
  const refs = draft.references.map((ref) => ref.source + '/' + ref.ref + ' (' + ref.kind + ')');
  const collisions = [
    ...comparison.duplicates.map((item) => 'duplicate ' + item.type + ' ' + (item.digest ?? item.id)),
    ...comparison.conflicts.map((item) => 'conflict ' + item.type + ' ' + item.digest),
    ...comparison.acknowledgements.map((id) => 'acknowledge ' + id),
  ];
  const first = draft.examples[0];
  const second = draft.examples.find((entry) => entry.source !== first.source);
  return [
    draft.digest + ' ' + draft.role + ' ' + draft.path + ' [' + draft.topic + ']',
    '  Rule — ' + draft.rule,
    ...[first, second].map(({ source, ref, example }) => '  ' + source + '/' + ref + ' — ' + example),
    '  Reason — ' + draft.reason,
    '  Benefit — ' + draft.benefit,
    '  References — ' + refs.join(', '),
    '  Conflicts and acknowledgements — ' + (collisions.join(', ') || 'none'),
  ].join('\n');
}

export function printLearning(result, print = console.error) {
  if (result.learningWarning) print(result.learningWarning);
  if (result.learningSuggestion) {
    print('Project learning draft for human review. Protected decision status unchecked.');
    print(formatLearningDraft(result.learningSuggestion));
  }
}
