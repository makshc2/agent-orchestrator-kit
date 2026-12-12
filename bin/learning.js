import { createHash } from 'node:crypto';
import { CANONICAL_ROLE_TOKENS, closed, readKnowledge, readProjectJson, safeText, slug, validKnowledgePath } from './project-knowledge.js';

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

function canonical(incident) {
  return JSON.stringify((incident.kind === 'check' ? CHECK : BASE).map((key) => incident[key]));
}

// { incidents, knowledge, error }: absent files yield empty lists; any invalid input yields error and empty lists.
export function loadLearningInputs(root, roles) {
  const failed = (error) => ({ incidents: [], knowledge: [], error });
  const data = readProjectJson(root, 'learning.json');
  if (data === null) return failed('learning data is unreadable, oversized, not a regular file or not JSON');
  const error = data === undefined ? null : validateLearning(data, roles);
  if (error) return failed(error);
  const knowledge = readKnowledge(root, roles);
  if (knowledge === null) return failed('project knowledge registry is invalid');
  return { incidents: data === undefined ? [] : data.incidents, knowledge, error: null };
}

export function normalizeRule(text) {
  return String(text).trim().replace(/\s+/g, ' ').toLowerCase();
}

function sha256(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function reference(incident) {
  const ref = { source: incident.source, ref: incident.ref, kind: incident.kind };
  if (incident.kind === 'check') Object.assign(ref, { fingerprint: incident.fingerprint, check: incident.check });
  return ref;
}

// Drafts for groups with at least two distinct source/ref pairs, sorted by key.
export function buildDrafts(incidents) {
  const groups = new Map();
  for (const incident of incidents) {
    const rule = normalizeRule(incident.rule);
    const id = JSON.stringify([incident.topic, incident.role, incident.path, rule]);
    if (!groups.has(id)) groups.set(id, { topic: incident.topic, role: incident.role, path: incident.path, rule, pairs: new Map() });
    const pairs = groups.get(id).pairs;
    const pair = `${incident.source}\0${incident.ref}`;
    if (!pairs.has(pair)) pairs.set(pair, incident);
  }
  const drafts = [];
  for (const group of groups.values()) {
    if (group.pairs.size < 2) continue;
    const sorted = [...group.pairs.values()].sort((a, b) => compare(a.source, b.source) || compare(a.ref, b.ref));
    const [first] = sorted;
    const draft = {
      key: sha256({ topic: group.topic, role: group.role, path: group.path, rule: group.rule }),
      topic: group.topic,
      role: group.role,
      path: group.path,
      rule: first.rule.trim().replace(/\s+/g, ' '),
      example: first.example.trim(),
      reason: first.reason.trim(),
      benefit: first.benefit.trim(),
      scope: { role: group.role, path: group.path },
      references: sorted.map(reference),
    };
    draft.digest = sha256(draft);
    drafts.push(draft);
  }
  return drafts.sort((a, b) => compare(a.key, b.key));
}

// Rebuild from the snapshot alone. A matching hash cannot establish scope, key or reference validity.
export function validDraft(draft, digest) {
  if (!closed(draft, ['key', 'topic', 'role', 'path', ...TEXT, 'scope', 'references', 'digest'])) return false;
  const { digest: stored, ...body } = draft;
  if (stored !== digest || sha256(body) !== digest) return false;
  const { topic, role, path, rule, example, reason, benefit, references } = body;
  if (!Array.isArray(references) || references.length < 2) return false;
  const incidents = [];
  for (const ref of references) {
    if (!closed(ref, ref?.kind === 'check' ? ['source', 'ref', 'kind', 'fingerprint', 'check'] : ['source', 'ref', 'kind'])) return false;
    const incident = { ...ref, topic, role, path, rule, example, reason, benefit };
    if (incidentError(incident, incidents.length, CANONICAL_ROLE_TOKENS)) return false;
    incidents.push(incident);
  }
  return buildDrafts(incidents)[0]?.digest === digest;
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
  const pending = buildDrafts(incidents).filter((draft) => !closedDigests.has(draft.digest));
  return pending.map((draft) => ({
    draft,
    comparison: compareDraft(draft, { peers: pending.filter((peer) => peer !== draft), active, knowledge }),
  }));
}
