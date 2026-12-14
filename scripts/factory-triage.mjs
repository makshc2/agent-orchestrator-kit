export const tiers = ['Quick', 'Standard', 'Strict'];
export const QUICK_MAX_FILES = 3;
export const WIDE_FILES = 6;
export const SENSITIVE_PREFIXES = ['bin/', 'scripts/', 'templates/', 'profiles/', 'openspec/specs/', '.github/', 'package.json'];
export const STRICT_RISKS = ['security', 'secrets', 'credentials', 'migration', 'data-loss', 'release', 'publish', 'breaking-change'];
export const DESCRIPTION_KEYWORDS = ['security', 'secret', 'credential', 'migration', 'delete', 'breaking', 'release', 'publish',
  'безпек', 'секрет', 'міграці', 'видален', 'публікац', 'реліз'];

const list = value => Array.isArray(value) && value.length <= 50
  && value.every(item => typeof item === 'string' && item.trim() && item.length <= 200);
const hit = (path, prefix) => prefix.endsWith('/') ? path.startsWith(prefix) : path === prefix;

function normalize(path) {
  const clean = path.trim().replace(/^(?:\.\/)+/, '');
  if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.split('/').includes('..')) {
    throw Error('Invalid triage field paths');
  }
  return clean;
}

export function triage(input) {
  const { files, quick, local, knownCheck, highRisk } = input;
  for (const key of ['paths', 'risks', 'dependencies']) {
    if (input[key] !== undefined && !list(input[key])) throw Error('Invalid triage field ' + key);
  }
  const paths = input.paths === undefined ? null : [...new Set(input.paths.map(normalize))];
  if (paths && paths.length > files) throw Error('Invalid triage field paths');
  const risks = input.risks === undefined ? null : [...new Set(input.risks.map(item => item.trim().toLowerCase().replace(/[\s_]+/g, '-')))];
  const dependencies = input.dependencies === undefined ? null : [...new Set(input.dependencies.map(item => item.trim()))];
  const text = typeof input.description === 'string' ? input.description.toLowerCase() : '';
  const keywords = DESCRIPTION_KEYWORDS.filter(word => text.includes(word));
  const sensitive = SENSITIVE_PREFIXES.filter(prefix => (paths ?? []).some(path => hit(path, prefix)));
  const reasons = [];
  const add = (tier, code, detail) => reasons.push({ tier, code, detail });
  if (highRisk) add('Strict', 'high-risk-flag', 'highRisk is true');
  for (const risk of risks ?? []) {
    if (STRICT_RISKS.includes(risk)) add('Strict', 'risk-declared:' + risk, 'declared risk ' + risk);
  }
  if (files >= WIDE_FILES && sensitive.length) {
    add('Strict', 'wide-sensitive-scope', files + ' files (wide from ' + WIDE_FILES + ') touching ' + sensitive.join(', '));
  }
  if (files > QUICK_MAX_FILES) add('Standard', 'files-over-quick-limit', files + ' files, Quick allows ' + QUICK_MAX_FILES);
  if (!quick) add('Standard', 'quick-not-requested', 'operator did not request Quick');
  if (!local) add('Standard', 'not-local', 'change is not local');
  if (!knownCheck) add('Standard', 'no-known-check', 'no known check is available');
  for (const prefix of sensitive) add('Standard', 'sensitive-path:' + prefix, 'touches ' + prefix);
  for (const risk of risks ?? []) {
    if (!STRICT_RISKS.includes(risk)) add('Standard', 'risk-other:' + risk, 'declared risk ' + risk);
  }
  for (const word of keywords) add('Standard', 'risk-keyword:' + word, 'description mentions ' + word);
  if (dependencies?.length) add('Standard', 'dependencies-declared', dependencies.length + ' declared dependencies');
  if (!reasons.length) add('Quick', 'quick-eligible', 'small local change with a known check');
  const unknown = ['paths', 'risks', 'dependencies'].filter(key => input[key] === undefined);
  if (!text) unknown.push('description');
  return {
    recommended: reasons[0].tier,
    reasons,
    signals: {
      files, quick, local, knownCheck, highRisk,
      paths: paths ?? 'unknown', risks: risks ?? 'unknown', dependencies: dependencies ?? 'unknown',
      keywords: text ? keywords : 'unknown',
    },
    unknown,
  };
}
