import { isDeepStrictEqual } from 'node:util';
import { randomBytes, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { readHooksConfig } from '../adapters/shared.js';
import { listPrimaryRecords } from '../store.js';
import { PROOF_MARKER } from './learning-proof.js';
import { resolveBinding, taskFiles } from '../binding.js';
import { resolvePolicyOptions } from '../install.js';
import { changedPaths, fingerprint, narrowTools } from './fingerprint.js';
import { withLease } from './jobs.js';
import { recordOutcome } from './outcomes.js';
import { changeStore } from './stores.js';
import { buildTestOutcome } from './test-outcomes.js';

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function readYamlScalar(raw) {
  const value = String(raw || '').trim();
  const quoted = value.match(/^"([^"]*)"|^'([^']*)'/);
  if (quoted) return quoted[1] !== undefined ? quoted[1] : quoted[2];
  return value.replace(/(^|\s)#.*$/, '').trim();
}

export function readTestCommand(content) {
  let inVerifier = false;
  let childIndent = null;
  for (const line of String(content || '').split(/\r?\n/)) {
    if (/^verifier:\s*(#.*)?$/.test(line)) {
      inVerifier = true;
      childIndent = null;
      continue;
    }
    if (inVerifier && (/^#/.test(line) || /^\S/.test(line))) {
      if (/^\S/.test(line)) break;
      continue;
    }
    if (!inVerifier || /^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    const entry = line.match(/^(\s+)([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (!entry) continue;
    if (childIndent === null) childIndent = entry[1];
    if (entry[1] !== childIndent) continue;
    if (entry[2] === 'test_command') return readYamlScalar(entry[3]);
  }
  return '';
}

function git(projectDir, args) {
  try {
    return execFileSync('git', ['-C', projectDir, ...args], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function evidenceKey(base, actual, scope) {
  return sha256(JSON.stringify({ base, actual, scope })).slice(0, 16);
}

function runProcess(command, cwd, timeoutMs, proof, env) {
  return new Promise((resolvePromise) => {
    const lines = [];
    let spawned = false;
    let timedOut = false;
    let settled = false;
    const child = spawn(command, {
      cwd,
      shell: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    const push = (chunk) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line === '') continue;
        lines.push(line);
        if (lines.length > 20) lines.shift();
      }
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    if (proof) child.stdout.on('data', proof.start(command));
    child.once('spawn', () => { spawned = true; });
    const killGroup = (signal) => {
      try {
        process.kill(-child.pid, signal);
      } catch {
        try { child.kill(signal); } catch { /* already gone */ }
      }
    };
    let killTimer = null;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup('SIGTERM');
      killTimer = setTimeout(() => killGroup('SIGKILL'), 500);
    }, timeoutMs);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolvePromise(result);
    };
    child.on('error', () => finish({ exitCode: 1, signal: null, timedOut, lines, spawned, error: true, closed: false }));
    child.on('close', (code, signal) => finish({ exitCode: code, signal, timedOut, lines, spawned, error: false, closed: true }));
  });
}

// Shared with the read-only PR report: the same verifier config parsing and fingerprint options.
export function readVerifierConfig(projectDir) {
  let orch = '';
  try {
    orch = readFileSync(resolve(projectDir, '.agents', 'orchestrator.yaml'), 'utf8');
  } catch {
    orch = '';
  }
  const config = readHooksConfig(projectDir);
  const resolved = resolvePolicyOptions('verification', config.hooks?.policies?.verification?.options ?? {});
  return {
    ok: resolved.ok,
    options: resolved.ok ? resolved.options : null,
    baseCommand: readTestCommand(orch),
    baseDigest: sha256(readTestCommand(orch)),
  };
}

const hexDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const canonicalFiles = files => [...new Set(files)].sort();

function sameRequest(record, base, actual, scope) {
  const saved = record?.scope;
  return saved?.mode === scope.mode && saved.reason === scope.reason
    && Array.isArray(saved.files) && isDeepStrictEqual(canonicalFiles(saved.files), scope.files)
    && record.baseDigest === sha256(base) && record.actualDigest === sha256(actual);
}

function identity(record) {
  const { evidenceId, ...fields } = record;
  return sha256(JSON.stringify(fields));
}

// Session identity authorizes access. The stored proof belongs to a change in one worktree.
export function validSuccess(record, { key, ids, changeId, digest, baseDigest }) {
  if (!ids || !record || record.version !== 1 || record.key !== key || !/^[a-f0-9]{16}$/.test(key)
      || !changeId || record.changeId !== changeId || !ids.repoId || !ids.worktreeId
      || record.repoId !== ids.repoId || record.worktreeId !== ids.worktreeId) return false;
  const { scope, status } = record;
  if (!['full', 'narrowed'].includes(status) || scope?.mode !== status
      || !Array.isArray(scope.files) || !scope.files.every(file => typeof file === 'string' && file)
      || !isDeepStrictEqual(scope.files, canonicalFiles(scope.files))) return false;
  if (status === 'full' ? record.actualDigest !== baseDigest || scope.reason !== undefined
    : typeof scope.reason !== 'string' || !scope.reason.trim()) return false;
  return record.spawned === true && record.closed === true && record.error === false
    && record.signal === null && record.timedOut === false && record.exitCode === 0
    && record.unstable === false && record.reusable === true
    && hexDigest(baseDigest) && baseDigest === record.baseDigest && hexDigest(record.actualDigest)
    && hexDigest(digest) && digest === record.inputDigest && digest === record.postDigest
    && hexDigest(record.toolDigest) && hexDigest(record.runId) && record.evidenceId === identity(record);
}

async function persist(projectDir, ids, changeId, key, record) {
  const store = changeStore(projectDir, ids, changeId);
  if (!store) return null;
  await store.transact('verification-evidence', key, () => record);
  await store.transact('verification-evidence', 'latest', () => record);
  return record;
}

export async function runVerification({
  projectDir,
  ids,
  changeId,
  narrowCommand = null,
  reason = null,
  sessionId = null,
  agentId = null,
  taskId = null,
  ownerToken = null,
  proof = null,
  transient = false,
} = {}) {
  const store = changeStore(projectDir, ids, changeId);
  if (!store) return { ok: false, reason: 'change-required', record: null, reportLines: [] };
  const failure = reason => ({ ok: false, reason, record: null, reportLines: [] });
  const initial = readVerifierConfig(projectDir);
  if (!initial.ok) return failure('config-invalid');
  const { baseCommand: base, baseDigest, options } = initial;
  const actual = narrowCommand ? String(narrowCommand) : base;
  async function bindingNow() {
    const binding = await resolveBinding({ projectDir, ids, sessionId, agentId });
    if (!sessionId || binding?.sessionId !== sessionId || binding.changeId !== changeId
        || (binding.agentId ?? null) !== agentId || (taskId != null && binding.task !== taskId)) return null;
    try {
      const files = canonicalFiles(taskFiles(projectDir, changeId, binding.task));
      if (isDeepStrictEqual(files, canonicalFiles(binding.files))) return { task: binding.task, files };
    } catch { /* The task may no longer exist. */ }
    return null;
  }
  const binding = await bindingNow();
  if (!binding) return failure('binding-mismatch');
  const scope = narrowCommand
    ? { mode: 'narrowed', reason: reason ?? '', files: binding.files }
    : { mode: 'full', files: binding.files };
  let key = evidenceKey(base, actual, scope);
  return withLease({ projectDir, ids, ownerToken, timeoutMs: options.timeoutMs }, async ({signal, renew}) => {
    async function authorized() {
      return isDeepStrictEqual(binding, await bindingNow())
        && isDeepStrictEqual(initial, readVerifierConfig(projectDir))
        && !signal.aborted && (await renew()).ok;
    }
    if (!await authorized()) return failure('binding-mismatch');
    const headBefore = git(projectDir, ['rev-parse', 'HEAD'])?.trim() ?? null;
    if (!actual.trim()) {
      const outcome = buildTestOutcome({ command: '' });
      const record = {
        status: outcome.status,
        testsLine: outcome.testsLine,
        baseDigest: sha256(base),
        actualDigest: sha256(''),
        scope,
        reusable: true,
        unstable: false,
        head: headBefore,
        inputDigest: null,
        tasksDigest: null,
        handoffDigest: null,
      };
      if (transient) return { ok: true, key, reused: false, record, reportLines: [], head: headBefore };
      await persist(projectDir, ids, changeId, key, record);
      await recordOutcome({
        projectDir,
        ids,
        outcome: {
          policy: 'verification',
          status: record.status,
          reason: 'no-test-command',
          changeId,
          sessionId,
          agentId,
          taskId: binding.task,
          evidence: { digest: null, freshness: 'skipped', scope },
        },
      });
      return { ok: true, key, reused: false, record, reportLines: [], head: headBefore };
    }

    const env = { ...process.env };
    delete env[PROOF_MARKER];
    const pre = await fingerprint(projectDir, changeId, options, env);
    if (pre.unstable) return failure('unstable-read');
    const tools = narrowCommand ? await narrowTools(actual, env, projectDir) : null;
    const tool = narrowCommand ? tools?.digest : baseDigest;
    const records = () => listPrimaryRecords({ projectDir, scope: { ...ids, changeId }, namespace: 'verification-evidence' });
    let keyScope = scope;
    if (!transient) {
      const entries = await records();
      // Migrate an old order-dependent key in place, without trusting its contents.
      const match = entries.find(entry => entry.key === key) ?? entries.find(({key: oldKey, value}) =>
        sameRequest(value, base, actual, scope) && oldKey === evidenceKey(base, actual, value.keyScope ?? value.scope));
      const existing = match?.value;
      if (match && match.key !== key) {
        key = match.key;
        keyScope = existing.keyScope ?? existing.scope;
      }
      if (sameRequest(existing, base, actual, scope) && existing.toolDigest === tool
          && validSuccess(existing, { key, ids, changeId, digest: pre.digest, baseDigest })) {
        if (!await authorized()) return failure('binding-mismatch');
        const live = (await records()).find(entry => entry.key === key);
        if (!isDeepStrictEqual(live, match)) return failure('evidence-changed');
        await store.transact('verification-evidence', 'latest', () => existing);
        return { ok: true, key, reused: true, record: existing, reportLines: [], head: headBefore };
      }
    }
    if (!await authorized()) return failure('binding-mismatch');
    const started = Date.now();
    const ran = await runProcess(actual, projectDir, options.timeoutMs, transient ? null : proof, env);
    const post = await fingerprint(projectDir, changeId, options);
    const drifted = pre.digest !== post.digest || post.unstable || !await authorized()
      || !tool || (Boolean(narrowCommand) && tool !== (await narrowTools(actual, process.env, projectDir))?.digest);
    // What moved while the command ran, so a `concurrent-change` result can name the files that caused it.
    const changed = pre.digest !== post.digest ? changedPaths(pre, post) : post.unstable ? post.changed ?? [] : [];
    const drift = !drifted ? [] : changed.length ? changed : [tool ? '(inputs)' : '(tools)'];
    const outcome = buildTestOutcome({
      command: base,
      narrowCommand: narrowCommand ? actual : null,
      scope: scope.files,
      reason: reason ?? '',
      exitCode: ran.timedOut ? null : ran.exitCode,
      ran: !ran.timedOut,
    });
    const status = ran.timedOut ? 'timeout' : (drifted ? 'not-run' : outcome.status);
    const record = {
      version: 1, key, ...(keyScope !== scope && { keyScope }), changeId, repoId: ids.repoId, worktreeId: ids.worktreeId,
      runId: randomBytes(32).toString('hex'), toolDigest: tool, ...(tools && { toolRefs: tools.refs }),
      spawned: ran.spawned, closed: ran.closed, error: ran.error, timedOut: ran.timedOut,
      status,
      testsLine: ran.timedOut ? 'tests: not run (timeout)' : (drifted ? 'tests: not run (concurrent write)' : outcome.testsLine),
      baseDigest: sha256(base),
      actualDigest: sha256(actual),
      scope,
      exitCode: ran.exitCode,
      signal: ran.signal,
      reusable: !ran.timedOut && !drifted && (status === 'full' || status === 'narrowed'),
      unstable: drifted,
      head: post.head,
      inputDigest: pre.digest,
      postDigest: post.digest,
      tasksDigest: post.tasksDigest,
      handoffDigest: post.handoffDigest,
      environment: post.environment,
      durationMs: Date.now() - started,
      counts: null,
    };
    record.evidenceId = identity(record);
    if (record.reusable && !validSuccess(record, { key, ids, changeId, digest: post.digest, baseDigest })) {
      return failure('invalid-success');
    }
    if (transient) return { ok: true, key, reused: false, record, reportLines: [], head: headBefore };
    const persisted = await persist(projectDir, ids, changeId, key, record);
    await recordOutcome({
      projectDir,
      ids,
      outcome: {
        policy: 'verification',
        status: record.status,
        reason: ran.timedOut ? 'timeout' : (drifted ? 'concurrent-change' : record.status),
        duration: record.durationMs,
        changeId,
        sessionId,
        agentId,
        taskId: binding.task,
        evidence: { digest: record.inputDigest, freshness: drifted ? 'unstable' : 'current', scope },
      },
    });
    if (persisted) proof?.send(changeId, key, record, ran);
    return { ok: true, key, reused: false, record, reportLines: ran.lines, head: headBefore, ...(drift.length && { drift }) };
  });
}
