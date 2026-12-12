import { withProtectedState } from './learning-ledger.js';
import { PROJECTION_ROOT, REGISTERED_CHECKS, readProjection, writeProjection } from './rule-projection.js';

const HEX = /^[0-9a-f]{64}$/;

function validSample(sample) {
  return sample !== null && typeof sample === 'object' && sample.complete === true &&
    Number.isInteger(sample.eligibleFiles) && sample.eligibleFiles > 0 &&
    Number.isInteger(sample.findings) && sample.findings >= 0;
}

function inputError(digest, check, checks) {
  if (typeof digest !== 'string' || !HEX.test(digest)) return 'rule digest must be 64 lowercase hex characters';
  if (!checks.includes(check)) return 'rule check is not registered';
  return null;
}

function projectionOptions({ rulesRoot = PROJECTION_ROOT, fs, uid, checks }) {
  return { root: rulesRoot, uid, checks, ...(fs ? { fs } : {}) };
}

function current(project, opts) {
  const read = readProjection(project, opts);
  if (!read.ok) return read;
  return { ok: true, projection: read.absent ? { version: 1, project, bindings: [] } : read.projection };
}

// Binds an active digest once, in observe, from a complete sample computed by the caller in a trusted maintainer clone.
// sample: { complete, eligibleFiles, findings }. Ledger options (root, rulesRoot, fs, uid, platform) are injectable.
// { ok, binding } | { ok: false, error }.
export function observeRule({ project, digest, check, sample } = {}, { checks = REGISTERED_CHECKS, ...opts } = {}) {
  const invalid = inputError(digest, check, checks);
  if (invalid) return { ok: false, error: invalid };
  if (!validSample(sample)) return { ok: false, error: 'rule observation requires a complete sample with eligible files' };
  return withProtectedState(project, opts, ({ active, uid }) => {
    const draft = active.find((item) => item.digest === digest);
    if (!draft) return { ok: false, error: 'rule digest is not active advice' };
    const popts = projectionOptions({ ...opts, uid, checks });
    const read = current(project, popts);
    if (!read.ok) return read;
    if (read.projection.bindings.some((b) => b.digest === digest)) return { ok: false, error: 'rule digest is already bound' };
    const binding = { digest, path: draft.scope.path, check, mode: 'observe', files: sample.eligibleFiles, findings: sample.findings };
    const written = writeProjection(project, { ...read.projection, bindings: [...read.projection.bindings, binding] }, popts);
    return written.ok ? { ok: true, binding } : written;
  });
}

// Promotes the exact still-active observed digest/check pair to enforce, keeping its sample counts.
export function enforceRule({ project, digest, check } = {}, { checks = REGISTERED_CHECKS, ...opts } = {}) {
  const invalid = inputError(digest, check, checks);
  if (invalid) return { ok: false, error: invalid };
  return withProtectedState(project, opts, ({ active, uid }) => {
    if (!active.some((item) => item.digest === digest)) return { ok: false, error: 'rule digest is not active advice' };
    const popts = projectionOptions({ ...opts, uid, checks });
    const read = current(project, popts);
    if (!read.ok) return read;
    const found = read.projection.bindings.find((b) => b.digest === digest);
    if (!found || found.check !== check || found.mode !== 'observe') return { ok: false, error: 'rule digest has no matching observed binding' };
    const binding = { ...found, mode: 'enforce' };
    const bindings = read.projection.bindings.map((b) => (b.digest === digest ? binding : b));
    const written = writeProjection(project, { ...read.projection, bindings }, popts);
    return written.ok ? { ok: true, binding } : written;
  });
}
