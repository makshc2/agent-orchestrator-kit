import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedTimeMs, expectedTokens } from '../scripts/factory-targets.mjs';

// The two finished Strict runs on Claude the numbers are fitted to: 4 files took 1.0M tokens in 198 s,
// 20 files took 12.0M tokens in 1800 s. A target is an orientation: within a factor of two is the goal.
test('the targets sit within a factor of two of the finished runs they are fitted to', () => {
  for (const [files, tokens, seconds] of [[4, 1.0e6, 198], [20, 11.97e6, 1800]]) {
    const target = expectedTokens('Strict', files);
    assert.ok(target >= tokens / 2 && target <= tokens * 2, files + ' files: ' + target);
    assert.ok(expectedTimeMs('Strict', files) >= seconds * 500 && expectedTimeMs('Strict', files) <= seconds * 3000, files + ' files');
  }
});

test('a target grows with the files, never falls below the floor and is a round number', () => {
  const tokens = [1, 2, 3, 4, 8, 15, 20, 40].map(files => expectedTokens('Strict', files));
  assert.deepEqual(tokens, [...tokens].sort((a, b) => a - b));
  assert.equal(expectedTokens('Strict', 1), 700000);
  assert.equal(expectedTokens('Standard', 1), 300000);
  assert.equal(expectedTimeMs('Strict', 1), 300000);
  assert.equal(expectedTimeMs('Standard', 1), 180000);
  for (const files of [4, 7, 20, 123]) {
    assert.equal(expectedTokens('Strict', files) % 10000, 0);
    assert.equal(expectedTimeMs('Strict', files) % 10000, 0);
  }
  assert.equal(expectedTokens('Strict', 20), 9840000);
  assert.equal(expectedTimeMs('Strict', 20), 1800000);
  // The largest request stays a safe integer, so the budget can validate it.
  assert.ok(Number.isSafeInteger(expectedTokens('Strict', 10000)) && Number.isSafeInteger(expectedTimeMs('Strict', 10000)));
});

test('a target for an impossible request is refused', () => {
  for (const files of [0, -1, 1.5, '4', null, NaN, undefined]) {
    assert.throws(() => expectedTokens('Strict', files), { message: 'Invalid file count' });
    assert.throws(() => expectedTimeMs('Strict', files), { message: 'Invalid file count' });
  }
  for (const tier of ['Quick', 'strict', undefined]) {
    assert.throws(() => expectedTokens(tier, 4), { message: 'Invalid tier' });
    assert.throws(() => expectedTimeMs(tier, 4), { message: 'Invalid tier' });
  }
});
