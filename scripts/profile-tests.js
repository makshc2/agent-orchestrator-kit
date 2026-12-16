// Run once per resource check: node scripts/profile-tests.js > /tmp/run1.json
// Combine: node scripts/profile-tests.js /tmp/run{1,2,3}.json
import { run } from 'node:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function collect(events, files) {
  const pending = new Set(files);
  const rows = [];
  const stack = [];
  const occurrences = new Map();
  let summary;
  const incomplete = new Set();
  for await (const { type, data } of events) {
    const { name, file, nesting, details } = data;
    if (type === 'test:summary' && !file) summary = data;
    if (type === 'test:complete' && name === file && pending.delete(file)) {
      rows.push({ kind: 'file', key: relative('.', file), ms: details.duration_ms });
    }
    // start/pass events are ordered for reporting even with concurrent tests.
    if (type === 'test:start') {
      if (nesting) stack[nesting - 1].group = true;
      stack[nesting] = { name };
    }
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    if (name === file || type === 'test:fail' || data.skip !== undefined || data.todo !== undefined) {
      // Drain the runner before deleting the workers' temporary directory.
      incomplete.add(relative('.', file));
      stack.pop();
      continue;
    }
    const kind = stack[nesting].group || details.type === 'suite' ? 'group' : 'test';
    const origin = JSON.stringify([relative('.', file), data.line, data.column, ...stack.map(s => s.name)]);
    const number = (occurrences.get(origin) ?? 0) + 1;
    occurrences.set(origin, number);
    rows.push({ kind, key: origin + '#' + number, ms: details.duration_ms });
    stack.pop();
  }
  if (incomplete.size) throw new Error('Incomplete profile in ' + [...incomplete].join(', '));
  if (!summary?.success || pending.size || !rows.some(row => row.kind === 'test')) {
    throw new Error('Incomplete profile, repeat the run');
  }
  return { rows, counts: summary.counts };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[sorted.length - 1 - middle]) / 2;
}

export function operations(records) {
  const categories = new Map();
  for (const record of records) {
    if (!categories.has(record.category)) categories.set(record.category, []);
    categories.get(record.category).push(record);
  }
  return [...categories].map(([category, samples]) => ({
    category, count: samples.length, failures: samples.filter(s => s.failed).length,
    totalMs: samples.reduce((sum, s) => sum + s.ms, 0),
    medianMs: median(samples.map(s => s.ms)),
  })).sort((a, b) => b.totalMs - a.totalMs);
}

export function aggregate(profiles) {
  if (profiles.length < 3) throw new Error('Need at least three full profiles');
  const samples = new Map();
  for (const { rows } of profiles) {
    const seen = new Set();
    for (const { key, kind, ms } of rows) {
      if (seen.has(key) || !Number.isFinite(ms)) throw new Error('Invalid sample ' + key);
      seen.add(key);
      if (!samples.has(key)) samples.set(key, { kind, times: [] });
      const sample = samples.get(key);
      if (sample.kind !== kind) throw new Error('Changed test hierarchy ' + key);
      sample.times.push(ms);
    }
  }
  const ranked = Array.from(samples, ([key, { kind, times }]) => {
    if (times.length !== profiles.length) throw new Error('Incomplete sample ' + key);
    return { key, kind, samples: times.length, medianMs: median(times) };
  }).sort((a, b) => b.medianMs - a.medianMs || (a.key < b.key ? -1 : 1));
  const tests = ranked.filter(r => r.kind === 'test');
  if (!tests.length) throw new Error('Empty profile');
  return {
    top20: tests.slice(0, 20), tests,
    groups: ranked.filter(r => r.kind === 'group'),
    files: ranked.filter(r => r.kind === 'file'),
    runs: profiles.map(({ elapsedMs, counts, records }) => ({ elapsedMs, counts, operations: operations(records) })),
    operations: operations(profiles.flatMap(p => p.records)),
  };
}

async function profile() {
  const files = readdirSync('test').filter(f => f.endsWith('.test.js')).sort().map(f => resolve('test', f));
  const directory = mkdtempSync(join(tmpdir(), 'kit-profile-'));
  try {
    const preload = new URL('./profile-processes.js', import.meta.url);
    preload.searchParams.set('output', directory);
    const start = performance.now();
    const events = run({ files, concurrency: 2, execArgv: ['--import', preload.href] });
    const report = await collect(events, files);
    const elapsedMs = performance.now() - start;
    const outputs = readdirSync(directory);
    if (outputs.length !== files.length) throw new Error('Missing process measurements');
    const records = outputs.flatMap(f => JSON.parse(readFileSync(join(directory, f), 'utf8')));
    return { ...report, elapsedMs, records };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const inputs = process.argv.slice(2);
  const report = inputs.length ? aggregate(inputs.map(f => JSON.parse(readFileSync(f, 'utf8')))) : await profile();
  console.log(JSON.stringify(report));
}
