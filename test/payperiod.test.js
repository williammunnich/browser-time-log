/**
 * payperiod.test.js - tests of the date and pay period arithmetic in
 * src/lib/payperiod.js. Run with `npm test`.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  addDays, dayKey, dayKeysInRange, daysBetween, parseDayKey, periodContaining, presetRange,
} from '../src/lib/payperiod.js';

/**
 * Get a pay period as two day keys, which are easy to compare.
 * @param {string} key - the day to look up
 * @param {object} settings - pay schedule
 * @returns {string[]} [first day key, last day key]
 */
function period(key, settings) {
  const found = periodContaining(parseDayKey(key), settings);
  return [dayKey(found.start), dayKey(found.end)];
}

test('day keys round-trip and reject impossible dates', () => {
  assert.equal(dayKey(parseDayKey('2026-12-22')), '2026-12-22');
  assert.throws(() => parseDayKey('2026-02-31'));
  assert.throws(() => parseDayKey('22/12/2026'));
  assert.throws(() => parseDayKey(''));
});

test('day arithmetic is not thrown off by daylight saving changes', () => {
  // In the US, clocks change on 2026-03-08 and 2026-11-01.
  assert.equal(daysBetween(parseDayKey('2026-03-01'), parseDayKey('2026-03-15')), 14);
  assert.equal(dayKey(addDays(parseDayKey('2026-10-31'), 2)), '2026-11-02');
  assert.deepEqual(dayKeysInRange('2026-02-27', '2026-03-02'), ['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  assert.deepEqual(dayKeysInRange('2026-03-02', '2026-03-01'), []);
});

test('biweekly periods count from the anchor, forwards and backwards', () => {
  const settings = { payType: 'biweekly', payAnchor: '2026-12-07' };
  assert.deepEqual(period('2026-12-07', settings), ['2026-12-07', '2026-12-20']);
  assert.deepEqual(period('2026-12-20', settings), ['2026-12-07', '2026-12-20']);
  assert.deepEqual(period('2026-12-22', settings), ['2026-12-21', '2027-01-03']);
  assert.deepEqual(period('2026-12-06', settings), ['2026-11-23', '2026-12-06']);
});

test('weekly periods start on the weekday of the anchor', () => {
  const settings = { payType: 'weekly', payAnchor: '2026-12-06' }; // a Sunday
  assert.deepEqual(period('2026-12-22', settings), ['2026-12-20', '2026-12-26']);
});

test('semimonthly periods are the 1st to 15th and the 16th to month end', () => {
  const settings = { payType: 'semimonthly' };
  assert.deepEqual(period('2026-12-15', settings), ['2026-12-01', '2026-12-15']);
  assert.deepEqual(period('2026-12-16', settings), ['2026-12-16', '2026-12-31']);
  assert.deepEqual(period('2027-02-20', settings), ['2027-02-16', '2027-02-28']);
});

test('monthly periods start on the chosen day of the month', () => {
  assert.deepEqual(period('2026-12-22', { payType: 'monthly', payMonthStartDay: 1 }), ['2026-12-01', '2026-12-31']);
  assert.deepEqual(period('2026-12-22', { payType: 'monthly', payMonthStartDay: 25 }), ['2026-11-25', '2026-12-24']);
  assert.deepEqual(period('2027-01-03', { payType: 'monthly', payMonthStartDay: 25 }), ['2026-12-25', '2027-01-24']);
});

test('presets give the right first and last day', () => {
  const settings = { payType: 'biweekly', payAnchor: '2026-12-07' };
  const today = parseDayKey('2026-12-22');
  assert.deepEqual(presetRange('today', today, settings), { from: '2026-12-22', to: '2026-12-22' });
  assert.deepEqual(presetRange('yesterday', today, settings), { from: '2026-12-21', to: '2026-12-21' });
  // This period so far: from the period's first day up to today, not to its end.
  assert.deepEqual(presetRange('this-period', today, settings), { from: '2026-12-21', to: '2026-12-22' });
  assert.deepEqual(presetRange('last-period', today, settings), { from: '2026-12-07', to: '2026-12-20' });
  assert.deepEqual(presetRange('last-period', parseDayKey('2026-12-10'), { payType: 'semimonthly' }), { from: '2026-11-16', to: '2026-11-30' });
});

test('unknown schedule or preset is an error', () => {
  assert.throws(() => periodContaining(new Date(), { payType: 'daily' }));
  assert.throws(() => presetRange('next-year', new Date(), { payType: 'semimonthly' }));
});
