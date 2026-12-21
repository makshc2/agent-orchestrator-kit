import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { project } from './fixtures/factory-cycle-project.js';

for (const scenario of ['browser', 'full-browser']) test('browser-location ' + scenario, t => {
  const p = project(t, scenario);
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.match(p.previous(), /"category":"browser".*"path":"tests\/cart.spec.ts","line":42/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.doesNotMatch(JSON.stringify([state.reviewHistory, state.checkHistory, p.previous()]), /PRIVATE_LOG|PRIVATE_ARG|browser.cjs/);
  assert.doesNotMatch(JSON.stringify([result, p.run(['status', 'demo', '--live', '--json']), p.run(['report', 'demo', '--json'])]), /cart.spec.ts|PRIVATE_LOG/);
  assert.equal(state.byRole.Reviewer.attempts, scenario === 'browser' ? 2 : 3);
});

test('tap-case-without-location preserves learning and permits full repair', t => {
  const p = project(t, 'full-tap');
  assert.equal(p.approve().phase, 'human-pr');
  assert.match(p.previous(), /"category":"assertion","locations":\[\],"omitted":1/);
  const state = JSON.parse(p.read('../../../.agents/factory/agents/demo.json'));
  assert.doesNotMatch(JSON.stringify([state.reviewHistory, p.previous()]), /red.cjs|PRIVATE_TITLE|cases/);
  const cache = JSON.parse(p.read('../../../.agents/factory/learning/cache.json'));
  assert.equal(cache.observations.length, 1);
  assert.equal(cache.observations[0].path, 'test/red.cjs');
  assert.match(cache.observations[0].fingerprint, /^[a-f0-9]{64}$/);
});

test('a full TAP run with more than 16 assertions keeps bounded evidence and repairs once', t => {
  const p = project(t, 'many-assertions');
  assert.equal(p.approve().phase, 'human-pr');
  assert.deepEqual(p.calls().slice(-6), ['implement', 'Reviewer', 'verify', 'implement', 'Reviewer', 'verify']);
  assert.match(p.previous(), /"category":"assertion"/);
  const cache = JSON.parse(p.read('../../../.agents/factory/learning/cache.json'));
  assert.equal(cache.observations.length, 16);
});

test('a full Node test exception can trigger repair without learning or leaking error text', t => {
  const p = project(t, 'test-exception');
  const result = p.approve();
  assert.equal(result.phase, 'human-pr');
  assert.equal(p.calls().filter(step => step === 'implement').length, 2);
  assert.match(p.previous(), /"category":"test-error".*"path":"error.test.cjs","line":1/);
  assert.doesNotMatch(JSON.stringify([result, p.previous()]), /PRIVATE_TITLE|PRIVATE_LOG|TestContext/);
  assert.equal(existsSync(join(p.cwd, '.agents/factory/learning/cache.json')), false);
});

test('a Node file crash outside a test cannot authorize repair or learning', t => {
  const p = project(t, 'file-crash');
  assert.equal(p.approve(1).phase, 'blocked');
  assert.equal(p.calls().filter(step => step === 'implement').length, 1);
  assert.equal(existsSync(join(p.cwd, '.agents/factory/learning/cache.json')), false);
});

test('nested TAP allows a local retry but cannot authorize a full retry or learning', t => {
  const local = project(t, 'nested');
  assert.equal(local.approve().phase, 'human-pr');
  assert.match(local.previous(), /"category":"assertion","locations":\[{"path":"test\/a.test.cjs","line":2}\],"omitted":0/);
  const full = project(t, 'full-nested');
  assert.equal(full.approve(1).phase, 'blocked');
  assert.equal(full.calls().filter(step => step === 'implement').length, 1);
  assert.equal(existsSync(join(full.cwd, '.agents/factory/learning/cache.json')), false);
});
