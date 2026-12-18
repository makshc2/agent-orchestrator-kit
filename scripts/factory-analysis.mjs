import { validateLanguage } from './factory-language.mjs';
import { execFile } from 'node:child_process';
import { CLEANUP_MS, providerTimeout, spawnTimed } from './factory-timeout.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchAnalysis } from './factory-providers.mjs';
import { supportedPair } from './factory-phase-models.mjs';
import { ANALYSIS_LIMIT } from './factory-analysis-reply.mjs';

export const coordinator = fileURLToPath(import.meta.url);
const slots = [1, 2, 3];
// A paid analysis must never be lost to a full pipe: JSON can spend six bytes on one character.
const replyBytes = 65536 + 6 * ANALYSIS_LIMIT;

// Keep each blocking provider in a separate process. Never put proposals on
// the command line or in a file shared with another analysis.
function worker(route, request, timeout) {
  return new Promise(resolveWorker => {
    const child = execFile(process.execPath, [coordinator, 'worker'], {
      encoding: 'utf8', timeout: timeout + CLEANUP_MS, killSignal: 'SIGKILL', maxBuffer: replyBytes,
    }, (error, output) => {
      if (error?.killed && error.code === null) {
        return resolveWorker({ diagnostic: { reason: 'ETIMEDOUT', exitCode: null } });
      }
      try {
        resolveWorker(error ? null : JSON.parse(output));
      } catch {
        resolveWorker(null);
      }
    });
    child.stdin.on('error', () => {}); // execFile reports a worker that exited before reading.
    child.stdin.end(JSON.stringify({ route, request, timeout }));
  });
}

function requestsForSlots(route, request) {
  if (!Array.isArray(request)) return slots.map(slot => ({ ...request, slot }));
  if (request.length !== slots.length || request.some(item => !item || item.slot !== undefined)) {
    throw Error('Invalid analysis requests');
  }
  if (request.some(item => item.language !== request[0].language)) throw Error('Task language changed');
  if (request[0].language !== undefined) validateLanguage(request[0].language);
  if (request.some(item => item.codexEffort !== undefined)
      && (route.provider !== 'codex' || !request.every(item => supportedPair(item.codexModel, item.codexEffort)))) {
    throw Error('Invalid analysis selection');
  }
  return slots.map((slot, i) => ({ ...request[i], slot }));
}

export function analyze(route, request, { cwd, timeout, onFailure }) {
  timeout = providerTimeout(timeout);
  const child = spawnTimed(process.execPath, [coordinator, 'batch'], {
    cwd, input: JSON.stringify({ route, request, timeout }), encoding: 'utf8',
    timeout: timeout + 2 * CLEANUP_MS, maxBuffer: slots.length * replyBytes,
  });
  if (child.error?.code === 'ETIMEDOUT') onFailure?.({ reason: 'ETIMEDOUT', exitCode: null });
  if (child.error || child.status !== 0) return slots.map(() => null);
  const replies = JSON.parse(child.stdout);
  if (!Array.isArray(replies) || replies.length !== slots.length) throw Error('Invalid analysis result');
  return replies.map((reply, index) => {
    if (!reply?.diagnostic) return reply;
    onFailure?.({ slot: index + 1, ...reply.diagnostic }, reply.excerpt);
    return null;
  });
}

if (process.argv[1] && resolve(process.argv[1]) === coordinator) {
  try {
    const { route, request, timeout } = JSON.parse(readFileSync(0, 'utf8'));
    if (process.argv[2] === 'worker') {
      const result = dispatchAnalysis(route, request, { cwd: process.cwd(), timeout });
      process.stdout.write(JSON.stringify(result));
    } else if (process.argv[2] === 'batch') {
      const requests = requestsForSlots(route, request);
      const results = await Promise.allSettled(requests.map(item => worker(route, item, timeout)));
      process.stdout.write(JSON.stringify(results.map(result => result.status === 'fulfilled' ? result.value : null)));
    } else process.exitCode = 1;
  } catch (error) {
    if (process.argv[2] === 'worker' && error.diagnostic) {
      process.stdout.write(JSON.stringify({ diagnostic: error.diagnostic, excerpt: error.excerpt }));
    } else process.exitCode = 1;
  }
}
