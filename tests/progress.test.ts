import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secondsLeft, timeLeftText, fraction, shortDuration } from '../public/lib/progress.js';

const T0 = Date.parse('2026-12-20T00:00:00Z');
const at = (seconds: number) => T0 + seconds * 1000;
const base = { startedAt: new Date(T0).toISOString(), done: 0, total: 0, expectedSeconds: null, step: 'Working' };

test('with nothing to go on, there is no estimate yet', () => {
  const clock = {};
  assert.equal(secondsLeft(base, clock, { now: at(3) }), null);
  assert.match(timeLeftText(base, {}, { now: at(3) }), /Working out how long is left/);
});

test('the last good run sets the expectation before any count moves', () => {
  const p = { ...base, expectedSeconds: 300 };
  assert.equal(secondsLeft(p, {}, { now: at(60) }), 240);
  assert.match(timeLeftText(p, {}, { now: at(60) }), /About 4 min to go, roughly 5 min in all/);
});

test('a count gives a pace once it has moved a couple of times', () => {
  const clock = {};
  secondsLeft({ ...base, done: 0, total: 100 }, clock, { now: at(0) });
  // Ten done in twenty seconds: ninety left at two seconds each.
  assert.equal(secondsLeft({ ...base, done: 10, total: 100 }, clock, { now: at(20) }), 180);
});

test('the pace starts again when the stage changes', () => {
  const clock = {};
  secondsLeft({ ...base, done: 50, total: 100, step: 'One' }, clock, { now: at(0) });
  secondsLeft({ ...base, done: 0, total: 10, step: 'Two' }, clock, { now: at(30) });
  assert.equal(secondsLeft({ ...base, done: 5, total: 10, step: 'Two' }, clock, { now: at(40) }), 10);
});

test('for the bulk of the work the pace beats the last run', () => {
  const clock = {};
  const p = { ...base, expectedSeconds: 1000, total: 100, phase: 'releases' };
  secondsLeft({ ...p, done: 0 }, clock, { now: at(0) });
  assert.equal(secondsLeft({ ...p, done: 50 }, clock, { now: at(50), paceWins: true }), 50);
  assert.equal(secondsLeft({ ...p, done: 50 }, clock, { now: at(50) }), 950);
});

test('a run past the last one says so rather than nearly done', () => {
  const p = { ...base, expectedSeconds: 60 };
  assert.match(timeLeftText(p, {}, { now: at(120) }), /Taking longer than last time \(1 min\)/);
  assert.match(timeLeftText(p, {}, { now: at(55) }), /Nearly done/);
});

test('the bar follows the count, else the clock, and never claims to be done early', () => {
  assert.equal(fraction({ ...base, done: 25, total: 100 }), 0.25);
  assert.equal(fraction({ ...base, expectedSeconds: 100 }, at(50)), 0.5);
  assert.equal(fraction({ ...base, expectedSeconds: 100 }, at(500)), 0.95);
  assert.equal(fraction(base, at(5)), 0.04);
});

test('short waits are given in seconds', () => {
  assert.equal(shortDuration(0.2), '1 s');
  assert.equal(shortDuration(4.1), '5 s');
  assert.equal(shortDuration(90), '2 min');
});
