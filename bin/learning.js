import { createHash } from 'node:crypto';
import { CANONICAL_ROLE_TOKENS, closed, readKnowledge, readProjectJson, safeText, slug, validKnowledgePath } from './project-knowledge.js';
import { groupKey, normalizeRule, readLearningCache, validObservations } from './learning-store.js';

export { normalizeRule };

const BASE = ['source', 'ref', 'kind', 'topic', 'role', 'path', 'rule', 'example', 'reason', 'benefit'];
const CHECK = [...BASE, 'fingerprint', 'check'];
const KINDS = ['review', 'check', 'correction'];
const TEXT = ['rule', 'example', 'reason', 'benefit'];

// Messages name only fixed field labels and positions, never input values.
function incidentError(incident, index, roles) {
  const at = `learning incident ${index + 1}`;
  if (!incident || typeof incident !== 'object' || Array.isArray(incident)) return `${at} is not an object`;
  if (!KINDS.includes(incident.kind)) return `${at} has an invalid kind`;
  if (!closed(incident, incident.kind === 'check' ? CHECK : BASE)) return `${at} has missing or unknown fields`;
  for (const field of ['source', 'ref', 'topic']) if (!slug(incident[field])) return `${at} has an invalid ${field}`;
  if (!roles.includes(incident.role)) return `${at} has an invalid role`;
  if (!validKnowledgePath(incident.path)) return `${at} has an invalid path`;
  for (const field of TEXT) if (!safeText(incident[field])) return `${at} has an invalid ${field}`;
  if (incident.kind === 'check') {
    if (typeof incident.fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(incident.fingerprint)) return `${at} has an invalid fingerprint`;
    if (!slug(incident.check)) return `${at} has an invalid check`;
  }
  return null;
}

// Returns null when valid, otherwise a sanitized message.
export function validateLearning(data, roles) {
  if (!closed(data, ['version', 'incidents']) || data.version !== 1 || !Array.isArray(data.incidents)) {
    return 'learning data must be version 1 with only an incidents list';
  }
  const pairs = new Map();
  for (const [index, incident] of data.incidents.entries()) {
    const error = incidentError(incident, index, roles);
    if (error) return error;
    const pair = `${incident.source}\0${incident.ref}`;
    const body = canonical(incident);
    if (pairs.has(pair) && pairs.get(pair) !== body) return `learning incident ${index + 1} reuses a source and ref with different content`;
    pairs.set(pair, body);
  }
  return null;
}

const values = (incident) => (incident.kind === 'check' ? CHECK : BASE).map((key) => incident[key]);
const canonical = (incident) => JSON.stringify(values(incident));
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byReference = (a, b) => compare(a.source, b.source) || compare(a.ref, b.ref);
const pairId = ({ source, ref }) => source + '\0' + ref;
const sourceGroup = (item) => item.source + '\0' + groupKey(item);

// The fingerprint includes even claims that do not form a draft or are shadowed by curated evidence.
function evidenceDigest(project, curated, automatic) {
  const ordered = (list) => [...list].sort(byReference).map(values);
  return sha256(['factory-learning-evidence-v1', project, ordered(curated), ordered(automatic)]);
}

export function loadLearningInputs(root, roles, { project, evidence } = {}) {
  const failed = (error) => ({ incidents: [], knowledge: [], error });
  const data = readProjectJson(root, 'learning.json');
  if (data === null) return failed('learning data is unreadable, oversized, not a regular file or not JSON');
  const error = data === undefined ? null : validateLearning(data, roles);
  if (error) return failed(error);
  const knowledge = readKnowledge(root, roles);
  if (knowledge === null) return failed('project knowledge registry is invalid');
  const curated = data?.incidents ?? [];
  let automatic;
  try {
    if (evidence === undefined) automatic = readLearningCache(root).observations;
    else {
      if (!closed(evidence, ['version', 'observations']) || evidence.version !== 1
          || !validObservations(evidence.observations)
          || Buffer.byteLength(JSON.stringify(evidence) + '\n') > 65536) return failed('invalid automatic evidence');
      automatic = evidence.observations;
    }
  } catch { return failed('automatic evidence is unavailable'); }
  const pairs = new Map(curated.map((item) => [pairId(item), canonical(item)]));
  const represented = new Set(curated.map(sourceGroup));
  const incidents = [...curated];
  for (const item of automatic) {
    const existing = pairs.get(pairId(item));
    if (existing !== undefined && existing !== canonical(item)) return failed('inconsistent evidence reference');
    if (!represented.has(sourceGroup(item))) incidents.push(item);
  }
  const result = { incidents, knowledge, error: null };
  if (project) {
    result.evidenceDigest = evidenceDigest(project, curated, automatic);
    result.requiresEvidenceDigest = automatic.length > 0 || evidence !== undefined;
  }
  return result;
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function reference(incident) {
  const ref = { source: incident.source, ref: incident.ref, kind: incident.kind };
  if (incident.kind === 'check') Object.assign(ref, { fingerprint: incident.fingerprint, check: incident.check });
  return ref;
}

// Version 1 counted distinct references. Only reconstructing old events uses that threshold.
function assemble(incidents, legacy) {
  const groups = new Map();
  for (const incident of incidents) {
    const key = groupKey(incident);
    if (!groups.has(key)) groups.set(key, new Map());
    const pairs = groups.get(key);
    const pair = pairId(incident);
    if (!pairs.has(pair)) pairs.set(pair, incident);
  }
  const drafts = [];
  for (const [key, pairs] of groups) {
    if (pairs.size < 2) continue;
    const sorted = [...pairs.values()].sort(byReference);
    const [first] = sorted;
    if (!legacy && first.source === sorted.at(-1).source) continue;
    const draft = {
      key,
      topic: first.topic,
      role: first.role,
      path: first.path,
      rule: first.rule.trim().replace(/\s+/g, ' '),
      example: first.example.trim(),
      reason: first.reason.trim(),
      benefit: first.benefit.trim(),
      scope: { role: first.role, path: first.path },
      references: sorted.map(reference),
    };
    if (!legacy) {
      draft.version = 2;
      draft.examples = sorted.map(({ source, ref, example }) => ({ source, ref, example: example.trim() }));
    }
    draft.digest = sha256(draft);
    drafts.push(draft);
  }
  return drafts.sort((a, b) => compare(a.key, b.key));
}

export function buildDrafts(incidents) {
  return assemble(incidents, false);
}

function legacyDigest({ version, examples, digest, ...body }) {
  return sha256(body);
}

// Rebuild from the snapshot alone. A matching hash cannot establish scope, key or reference validity.
export function validDraft(draft, digest) {
  const legacy = draft?.version === undefined;
  const keys = ['key', 'topic', 'role', 'path', ...TEXT, 'scope', 'references', 'digest'];
  if (!legacy) keys.push('version', 'examples');
  if (!closed(draft, keys)) return false;
  const { digest: stored, ...body } = draft;
  if (stored !== digest || sha256(body) !== digest) return false;
  const { topic, role, path, rule, example, reason, benefit, references } = body;
  if (!Array.isArray(references) || references.length < 2) return false;
  if (!legacy && (draft.version !== 2 || !Array.isArray(draft.examples)
      || draft.examples.length !== references.length)) return false;
  const incidents = [];
  for (const [index, ref] of references.entries()) {
    if (!closed(ref, ref?.kind === 'check' ? ['source', 'ref', 'kind', 'fingerprint', 'check'] : ['source', 'ref', 'kind'])) return false;
    const linked = legacy ? null : draft.examples[index];
    if (!legacy && (!closed(linked, ['source', 'ref', 'example'])
        || linked.source !== ref.source || linked.ref !== ref.ref || !safeText(linked.example))) return false;
    const incident = { ...ref, topic, role, path, rule, example: legacy ? example : linked.example, reason, benefit };
    // Only automatic records can have a Factory change name longer than a curated slug.
    if (!legacy && typeof ref.source === 'string' && ref.source.length > 64) {
      if (!validObservations([incident])) return false;
    } else if (incidentError(incident, index, CANONICAL_ROLE_TOKENS)) return false;
    incidents.push(incident);
  }
  return assemble(incidents, legacy)[0]?.digest === digest;
}

function overlaps(a, b) {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

// Collisions for one draft. Peers and active rules with the draft's own key are skipped (own revisions).
export function compareDraft(draft, { peers = [], active = [], knowledge = [] } = {}) {
  const rule = normalizeRule(draft.rule);
  const duplicates = [];
  const conflicts = [];
  const acknowledgements = [];
  for (const [type, rules] of [['draft', peers], ['active', active]]) {
    for (const other of rules) {
      if (other.key === draft.key || other.role !== draft.role || !overlaps(other.path, draft.path)) continue;
      if (normalizeRule(other.rule) === rule) duplicates.push({ type, digest: other.digest });
      else if (other.topic === draft.topic) conflicts.push({ type, digest: other.digest });
    }
  }
  for (const entry of knowledge) {
    if (entry.status !== 'confirmed' || !entry.roles.includes(draft.role) || !entry.paths.some((path) => overlaps(path, draft.path))) continue;
    if (normalizeRule(entry.text) === rule) duplicates.push({ type: 'knowledge', id: entry.id });
    else acknowledgements.push(entry.id);
  }
  const order = (a, b) => compare(a.type, b.type) || compare(a.digest ?? a.id, b.digest ?? b.id);
  return { duplicates: duplicates.sort(order), conflicts: conflicts.sort(order), acknowledgements: [...new Set(acknowledgements)].sort(compare) };
}

// Pending drafts (excluding decided digests) each with its comparison against other pending drafts, active rules and knowledge.
export function scanLearning(incidents, knowledge, { active = [], decided = [] } = {}) {
  const closedDigests = new Set(decided);
  const pending = buildDrafts(incidents).filter((draft) =>
    !closedDigests.has(draft.digest) && !closedDigests.has(legacyDigest(draft)));
  return pending.map((draft) => ({
    draft,
    comparison: compareDraft(draft, { peers: pending.filter((peer) => peer !== draft), active, knowledge }),
  }));
}
