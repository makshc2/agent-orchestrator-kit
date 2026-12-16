import { validateLanguage } from './factory-language.mjs';
import { execFile, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dispatchAnalysis } from './factory-providers.mjs';
import { supportedPair } from './factory-phase-models.mjs';

export const coordinator = fileURLToPath(import.meta.url);
const slots = [1, 2, 3];

// Keep each blocking provider in a separate process. Never put proposals on
// the command line or in a file shared with another analysis.
function worker(route, request, timeout) {
  return new Promise(resolveWorker => {
    const child = execFile(process.execPath, [coordinator, 'worker'], {
      encoding: 'utf8', timeout: timeout + 5000, killSignal: 'SIGKILL', maxBuffer: 65536,
    }, (error, output) => {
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

export function analyze(route, request, { cwd, timeout }) {
  const child = spawnSync(process.execPath, [coordinator, 'batch'], {
    cwd, input: JSON.stringify({ route, request, timeout }), encoding: 'utf8',
    timeout: timeout + 10000, killSignal: 'SIGKILL', maxBuffer: 3 * 65536,
  });
  if (child.error || child.status !== 0) return slots.map(() => null);
  const replies = JSON.parse(child.stdout);
  if (!Array.isArray(replies) || replies.length !== slots.length) throw Error('Invalid analysis result');
  return replies;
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
  } catch {
    process.exitCode = 1;
  }
}
