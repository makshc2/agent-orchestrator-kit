import test from 'node:test';
import assert from 'node:assert/strict';
import { UNTESTED_ALL, UNTESTED_CHARS, UNTESTED_LINES, finalUntested, parseUntested, recordUntested } from '../scripts/factory-untested.mjs';

test('a summary names what was not checked, one line each, cleaned and bounded', () => {
  const summary = [
    'Implemented the login form.',
    'NOT_TESTED_V1 Real KDC login — no domain here — a person signs in from a Windows domain machine.',
    '  NOT_TESTED_V1 indented marker is not at column zero',
    'text NOT_TESTED_V1 in the middle',
    'NOT_TESTED_V1 Dark mode\tcontrast —\u0007 no browser — open the page in dark mode.',
    'NOT_TESTED_V1 Real KDC login — no domain here — a person signs in from a Windows domain machine.',
    'NOT_TESTED_V1    ',
    'not_tested_v1 lowercase marker',
  ].join('\r\n');
  assert.deepEqual(parseUntested(summary), [
    'Real KDC login — no domain here — a person signs in from a Windows domain machine.',
    'Dark mode contrast — no browser — open the page in dark mode.',
  ]);
});

test('too many or too long lines are cut, and anything that is not text is ignored', () => {
  const many = Array.from({ length: 9 }, (_, i) => 'NOT_TESTED_V1 item ' + i).join('\n');
  assert.equal(parseUntested(many).length, UNTESTED_LINES);
  const [long] = parseUntested('NOT_TESTED_V1 ' + 'ж'.repeat(UNTESTED_CHARS + 50));
  assert.equal(Array.from(long).length, UNTESTED_CHARS);
  for (const value of [undefined, null, 5, {}, [], '']) assert.deepEqual(parseUntested(value), []);
});

test('the final list is the latest implementation and the review that accepted it', () => {
  let by = recordUntested(undefined, 'Implementer', ['A', 'B'], false);
  assert.deepEqual(finalUntested({ untestedBy: by }), ['A', 'B']);
  by = recordUntested(by, 'Reviewer', ['C', 'a'], true);
  assert.deepEqual(finalUntested({ untestedBy: by }), ['A', 'B', 'C']);
  // A review that asks for changes leaves nothing of its own; a new implementation drops the old review.
  assert.deepEqual(finalUntested({ untestedBy: recordUntested(by, 'Reviewer', ['D'], false) }), ['A', 'B']);
  assert.deepEqual(finalUntested({ untestedBy: recordUntested(by, 'Implementer', ['E'], false) }), ['E']);
});

test('a damaged checkpoint never produces a list that is unsafe to show', () => {
  for (const run of [undefined, null, {}, { untestedBy: null }, { untestedBy: [] }, { untestedBy: 'x' },
    { untestedBy: { Implementer: 'x', Reviewer: [1, null, {}, ''] } }]) assert.deepEqual(finalUntested(run), []);
  const run = { untestedBy: { Implementer: ['ok\u0000\n line', ...Array.from({ length: 20 }, (_, i) => 'n' + i)], Other: ['x'] } };
  const list = finalUntested(run);
  assert.equal(list.length, UNTESTED_ALL);
  assert.equal(list[0], 'ok line');
  assert.ok(list.every(item => !/[\p{Cc}]/u.test(item)));
});
