// Closed registry of pure rule checks over scoped diff inputs (add-rule-enforcement 1.2).
//
// runCheck(id, candidates) -> { check, eligibleFiles, findings }
//   candidates: captureDiff(...).candidates from bin/rule-diff.js ({ path, before, after, added }).
//   Throws an Error with code 'unknown-check' for any id not in CHECK_IDS; the id is never echoed.
// CHECK_IDS: frozen list of registered ids. isCheckId(id): registry membership.
//
// trailing-space-v1: every candidate is eligible; a finding is an added line (CR already stripped)
//   ending in space or tab.
// private-import-v1: candidates whose path ends in '.js' (case-sensitive) are eligible; a finding is
//   a distinct static one-line specifier present in after but not in before with a path segment
//   named exactly 'private'. Forms: import ... from '...', side-effect import '...', export ... from '...'.
//   require() and dynamic import() are out of scope.
// Supplied text is only matched with fixed regular expressions; it is never evaluated.

const IMPORT_FROM = /^\s*import\s+[^'"`\n]*?\bfrom\s*(['"])([^'"\n]+)\1\s*;?\s*$/;
const IMPORT_BARE = /^\s*import\s*(['"])([^'"\n]+)\1\s*;?\s*$/;
const EXPORT_FROM = /^\s*export\s+[^'"`\n]*?\bfrom\s*(['"])([^'"\n]+)\1\s*;?\s*$/;

export function importSpecifiers(text) {
  const found = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const match = IMPORT_FROM.exec(line) ?? IMPORT_BARE.exec(line) ?? EXPORT_FROM.exec(line);
    if (match) found.add(match[2]);
  }
  return found;
}

const isPrivate = (specifier) => specifier.split('/').includes('private');

function trailingSpace(candidates) {
  let findings = 0;
  for (const c of candidates) findings += c.added.filter((line) => /[ \t]$/.test(line)).length;
  return { eligibleFiles: candidates.length, findings };
}

function privateImport(candidates) {
  const eligible = candidates.filter((c) => c.path.endsWith('.js'));
  let findings = 0;
  for (const c of eligible) {
    const old = importSpecifiers(c.before);
    for (const spec of importSpecifiers(c.after)) if (!old.has(spec) && isPrivate(spec)) findings += 1;
  }
  return { eligibleFiles: eligible.length, findings };
}

const REGISTRY = new Map([
  ['trailing-space-v1', trailingSpace],
  ['trailing-space-v2', candidates => trailingSpace(candidates.filter(c => !/\.(?:md|mdc|markdown)$/i.test(c.path)))],
  ['private-import-v1', privateImport],
]);

export const CHECK_IDS = Object.freeze([...REGISTRY.keys()]);
export const isCheckId = (id) => typeof id === 'string' && REGISTRY.has(id);

export function runCheck(id, candidates) {
  if (!isCheckId(id)) {
    const error = new Error('unknown check id');
    error.code = 'unknown-check';
    throw error;
  }
  return { check: id, ...REGISTRY.get(id)(candidates) };
}
