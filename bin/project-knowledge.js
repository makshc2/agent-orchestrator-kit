import { closeSync, constants, lstatSync, openSync, readSync } from 'node:fs';
import { join } from 'node:path';

export const CANONICAL_ROLE_TOKENS = ['Explorer', 'Architect', 'Spec Reviewer', 'Implementer', 'Archiver', 'Design Intake'];
export const LIMIT = 64 * 1024;
const UNSAFE = [
  /[\p{Cc}\p{Zl}\p{Zp}]/u,
  /(?:^|[^\w.-])\/|~[^\s/]*\/|\\|[a-z]:\//i,
  /[a-z][\w+.-]*:\/\/|\bwww\.|[^\s@]+@[^\s@]+/i,
  /-----BEGIN [^-]*PRIVATE KEY|\bbearer\s+\S|\b(?:sk-|ghp_)[\w-]+/i,
  /(?:password|secret|token)["']?\s*[:=]/i,
];

export function safe(value) {
  return typeof value === 'string' && !UNSAFE.some((pattern) => pattern.test(value));
}

export function validKnowledgePath(value) {
  return safe(value) && value.split('/').every((part) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(part));
}

export function slug(value) {
  return safe(value) && value.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

export function closed(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function list(value, valid) {
  return Array.isArray(value) && value.length > 0 && value.every(valid);
}

export function safeText(value) {
  return safe(value) && !!value.trim() && [...value.trim()].length <= 240;
}

export function validRegistry(data, roles) {
  if (!closed(data, ['version', 'entries']) || data.version !== 1 || !Array.isArray(data.entries)) return false;
  const ids = new Set();
  for (const entry of data.entries) {
    if (!closed(entry, ['id', 'source', 'kind', 'status', 'roles', 'paths', 'text'])) return false;
    if (!slug(entry.id) || ids.has(entry.id) || !slug(entry.source)) return false;
    ids.add(entry.id);
    if (!['decision', 'lesson', 'example'].includes(entry.kind) || !['confirmed', 'stale'].includes(entry.status)) return false;
    if (!list(entry.roles, (role) => roles.includes(role)) || !list(entry.paths, validKnowledgePath)) return false;
    if (!safeText(entry.text)) return false;
  }
  return true;
}

// Undefined for absent, null for invalid, parsed JSON otherwise. Never propagate filesystem or parser details.
export function readProjectJson(root, name) {
  const parent = join(root, 'openspec');
  const path = join(parent, name);
  try {
    const directory = lstatSync(parent, { throwIfNoEntry: false });
    if (!directory) return undefined;
    if (!directory.isDirectory()) return null;
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (!file) return undefined;
    if (!file.isFile()) return null;
    const buffer = Buffer.alloc(LIMIT + 1);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let size = 0;
    try {
      while (size < buffer.length) {
        const count = readSync(fd, buffer, size, buffer.length - size);
        if (!count) break;
        size += count;
      }
    } finally {
      closeSync(fd);
    }
    if (size > LIMIT) return null;
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size)));
  } catch {
    return null;
  }
}

// Empty for absent, null for invalid.
export function readKnowledge(root, roles) {
  const data = readProjectJson(root, 'knowledge.json');
  if (data === undefined) return [];
  return validRegistry(data, roles) ? data.entries : null;
}

export function renderKnowledge(entries, role, paths) {
  const matches = entries.filter((entry) => entry.status === 'confirmed' && entry.roles.includes(role) &&
    entry.paths.some((scope) => paths.some((path) => path === scope || path.startsWith(scope + '/'))));
  matches.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const seen = new Set();
  const lines = [];
  for (const { id, kind, source, text } of matches) {
    const key = text.trim().replace(/\s+/g, ' ');
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(JSON.stringify({ id, kind, source, text: text.trim() }));
    if (lines.length === 3) break;
  }
  return lines.length ? ['Project knowledge (advisory)', ...lines].join('\n') : '';
}
