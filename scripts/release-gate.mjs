// Release gate: the full suite has to pass on the exact bytes that get published, and it never runs twice for the same bytes.
//
//   npm run release:gate             what `release:check` and `prepublishOnly` run
//   npm run release:gate -- --force  run the suite even when a proof exists
//
// `npm publish` stops at the one-time password after its tests, and a rehearsal with `--dry-run` runs them too, so one
// release used to run the whole suite three or four times on identical files. A green run now leaves a proof inside
// `.git`: a hash of every file Git does not ignore (content and executable bit) and of the installed dependencies, with
// the Node version. The next call that finds the same hash reuses the proof. Any edit, new or deleted file, version bump
// or reinstall changes the hash and the suite runs again. A run that fails, or during which files changed, leaves no proof.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROOF = 'agent-orchestrator-kit-suite-proof.json';
const sha = value => createHash('sha256').update(value).digest('hex');

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
}

function describeFile(path) {
  try {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) return 'link:' + readlinkSync(path);
    if (info.isFile()) return (info.mode & 0o111 ? 'x:' : 'f:') + sha(readFileSync(path));
    return 'other';
  } catch {
    return 'missing';
  }
}

// Tracked and untracked files that Git does not ignore, plus the lock of the installed dependencies.
// Null outside a Git checkout, where nothing can be proven.
export function fingerprint(cwd) {
  try {
    const files = [...new Set(git(cwd, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean))].sort();
    const hash = createHash('sha256');
    for (const file of files) hash.update(file + '\0' + describeFile(join(cwd, file)) + '\0');
    hash.update('installed\0' + describeFile(join(cwd, 'node_modules/.package-lock.json')) + '\0');
    return { digest: hash.digest('hex'), files: files.length };
  } catch {
    return null;
  }
}

export function proofPath(cwd) {
  try {
    return join(git(cwd, 'rev-parse', '--absolute-git-dir').trim(), PROOF);
  } catch {
    return null;
  }
}

const environment = () => ({ node: process.version, platform: process.platform, arch: process.arch });

function readProof(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const matches = (proof, print) => proof?.version === 1 && proof.fingerprint === print.digest
  && Object.entries(environment()).every(([key, value]) => proof[key] === value);

// The same command a developer types, so `npm test` stays the single definition of "the full suite".
function runSuite(cwd) {
  const windows = process.platform === 'win32';
  const child = spawnSync(windows ? 'npm.cmd' : 'npm', ['test'], { cwd, stdio: 'inherit', shell: windows });
  return child.status ?? 1;
}

// Returns 0 when the full suite has passed on the current tree, otherwise the status that must stop the release.
export function ensureSuite({ cwd = process.cwd(), force = false, run = runSuite, log = console.log, now = () => new Date() } = {}) {
  const before = fingerprint(cwd);
  const file = before && proofPath(cwd);
  const proof = file && !force ? readProof(file) : null;
  if (proof && matches(proof, before)) {
    log(`Release gate: the full suite already passed on this exact tree (${proof.at}, Node ${proof.node}, ${proof.files} files). `
      + 'Not running it again; use `npm run release:gate -- --force` to run it anyway.');
    return 0;
  }
  // An interrupted or failed run must not leave an older proof behind.
  if (file) rmSync(file, { force: true });
  log('Release gate: running the full suite (npm test).');
  const status = run(cwd);
  if (status !== 0) {
    log('Release gate: the suite failed, so nothing may be published.');
    return status || 1;
  }
  if (!before) {
    log('Release gate: the suite passed. This is not a Git checkout, so no proof is kept and the next call runs it again.');
    return 0;
  }
  const after = fingerprint(cwd);
  if (after?.digest !== before.digest) {
    log('Release gate: files changed while the suite ran, so its result does not describe what would be published. Run it again.');
    return 1;
  }
  writeFileSync(file, JSON.stringify({ version: 1, fingerprint: before.digest, ...environment(), files: before.files, at: now().toISOString() }) + '\n');
  log('Release gate: the full suite passed; the proof is kept for this exact tree.');
  return 0;
}

// Only as the entry point. The paths are compared after resolving links: a gate reached through a symbolic link that
// skipped itself would exit with 0 and look like a pass.
function isEntryPoint() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = ensureSuite({ cwd: fileURLToPath(new URL('..', import.meta.url)), force: process.argv.includes('--force') });
}
