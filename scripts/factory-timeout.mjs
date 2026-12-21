import { spawnSync } from 'node:child_process';
import { readAdapterDiagnostic } from './factory-provider-diagnostic.mjs';

const defaultTimeout = 30 * 60 * 1000;
const maximumTimeout = 24 * 60 * 60 * 1000;
export const CLEANUP_MS = 5000;
export const CODEX_TIMEOUT_EXIT = 124;

export function providerTimeout(timeout, env = process.env) {
  if (timeout === undefined) {
    const value = env.FACTORY_PROVIDER_TIMEOUT_MS;
    if (value === undefined) return defaultTimeout;
    timeout = /^[1-9]\d*$/.test(value) ? Number(value) : NaN;
  }
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > maximumTimeout) {
    throw Error('Invalid FACTORY_PROVIDER_TIMEOUT_MS');
  }
  return timeout;
}

export function spawnTimed(command, args, options) {
  const detached = process.platform !== 'win32';
  const child = spawnSync(command, args, { ...options, detached, shell: false, killSignal: 'SIGKILL' });
  // spawnSync kills only the immediate process. A CLI wrapper may have started
  // another executable that can still write to the workspace.
  if (detached && child.error && child.pid > 0) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already gone */ }
  }
  return child;
}

export function spawnProvider(command, args, options, codexAdapter = false) {
  const timeout = providerTimeout(options.timeout, options.env);
  if (!codexAdapter) return spawnTimed(command, args, { ...options, timeout });
  // Let the built-in adapter reap the CLI and remove its private schema and answer.
  // Quick can verify inside the CLI. Keep its fingerprinted environment unchanged.
  const child = spawnTimed(command, [...args, '--factory-timeout-ms', String(timeout)],
    { ...options, timeout: timeout + CLEANUP_MS });
  if (!child.error && child.status === CODEX_TIMEOUT_EXIT) {
    return { status: null, error: { code: 'ETIMEDOUT' } };
  }
  if (!child.error && child.status === 1) child.diagnostic = readAdapterDiagnostic(child.stdout);
  return child;
}
