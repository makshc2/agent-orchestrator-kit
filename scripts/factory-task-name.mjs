import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Words that name a kind of work or a kind of file, not the subject of the task.
const FILLER = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'these', 'those', 'are', 'was', 'were',
  'will', 'would', 'should', 'can', 'not', 'but', 'its', 'via', 'per', 'any', 'all', 'our', 'your', 'then', 'than',
  'add', 'fix', 'implement', 'update', 'create', 'make', 'use', 'remove', 'change', 'support', 'new', 'please',
  'pdf', 'doc', 'docs', 'file', 'files', 'http', 'https', 'www', 'com', 'html', 'todo']);
const WORDS = 2;
const SCAN = 4000;
const LONGEST = 24;

// The main English words of a description: the Latin words that carry the subject, most repeated first, in the
// order they appear. Cyrillic and other scripts are not transliterated; a chat agent that knows the task sends a
// `name` of its own (see the factory-prompt command), and this is the fallback when it does not.
export function slugOf(description) {
  const text = typeof description === 'string' ? description.slice(0, SCAN) : '';
  const found = new Map();
  for (const [index, match] of [...text.matchAll(/[A-Za-z][A-Za-z0-9]*/g)].entries()) {
    const word = match[0].toLowerCase().slice(0, LONGEST);
    if (word.length < 3 || FILLER.has(word)) continue;
    const seen = found.get(word);
    if (seen) seen.count++;
    else found.set(word, { word, count: 1, index });
  }
  const main = [...found.values()].sort((a, b) => b.count - a.count || a.index - b.index).slice(0, WORDS)
    .sort((a, b) => a.index - b.index).map(entry => entry.word);
  return main.join('-') || 'task';
}

export function taken(cwd, name) {
  if (['.agents/factory/agents/' + name + '.json', '.agents/factory/prompts/' + name, '.agents/factory/' + name + '.json',
    '.agents/factory/workflows/' + name + '.json', 'openspec/changes/' + name].some(path => existsSync(join(cwd, path)))) return true;
  try {
    return readdirSync(join(cwd, 'openspec/changes/archive')).some(entry => entry === name || entry.endsWith('-' + name));
  } catch { return false; }
}

// The first free name after a taken one: a short number at the end counts up (task-2, task-3) when the name without
// it is taken too; anything else, such as login-17-12, gets -2.
export function freeName(cwd, name) {
  const match = /^(.+)-([2-9]|[1-9]\d)$/.exec(name);
  const counted = match && taken(cwd, match[1]);
  const base = counted ? match[1] : name;
  for (let n = counted ? Number(match[2]) + 1 : 2; ; n++) {
    if (!taken(cwd, base + '-' + n)) return base + '-' + n;
  }
}

// Default Factory task name: the main English words of the description, then the planning date, day first,
// for example kerberos-sso-17-12-2026. An existing task, prompt or change adds -2, -3.
export function taskName(description, cwd, now = new Date()) {
  const day = [now.getDate(), now.getMonth() + 1].map(part => String(part).padStart(2, '0')).join('-');
  const base = slugOf(description) + '-' + day + '-' + now.getFullYear();
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : base + '-' + n;
    if (!taken(cwd, name)) return name;
  }
}
