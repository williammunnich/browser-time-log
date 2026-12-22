/**
 * tracker.test.js - tests of the counting rules in src/lib/tracker.js.
 *
 * Each test plays out a short story with a fake Chrome and a fake clock:
 * set what the user is doing, move the clock, tick, and check what was
 * credited. Run with `npm test`.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dayKey } from '../src/lib/payperiod.js';
import { getDay, saveSettings } from '../src/lib/store.js';
import { MAX_GAP_MS, appendSegment, createTracker, formatBadge } from '../src/lib/tracker.js';
import { makeFakeChrome, makeWindow } from './fake-chrome.js';

/** A fixed starting moment: 22 December 2026, 10:00 local time. */
const START = new Date(2026, 11, 22, 10, 0, 0).getTime();

/**
 * Build a fake Chrome, a clock the test can move, and a tracker using both.
 * @returns {{chrome: object, clock: {time: number}, tracker: object, today: function(): Promise<object>}}
 */
function setUp() {
  const chrome = makeFakeChrome();
  const clock = { time: START };
  const tracker = createTracker(chrome, () => clock.time);
  const today = () => getDay(chrome, dayKey(new Date(START)));
  return { chrome, clock, tracker, today };
}

test('credits time to the page in the focused window', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/doc', 'Doc A');
  await tracker.tick();
  clock.time += 30000;
  await tracker.tick();

  const record = await today();
  assert.equal(record.totalMs, 30000);
  assert.deepEqual(record.segments, [{ s: START, e: START + 30000, url: 'https://a.example/doc', title: 'Doc A' }]);
  assert.equal(chrome.badge.color, '#1a7f37');
});

test('counts nothing while the browser is in the background', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(false, 'https://a.example/', 'A');
  const state = await tracker.tick();
  clock.time += 30000;
  await tracker.tick();

  assert.equal(state.why, 'background');
  assert.equal((await today()).totalMs, 0);
});

test('stops when focus leaves the browser and resumes when it returns', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  clock.time += 20000;
  chrome.world.window = makeWindow(false, 'https://a.example/', 'A'); // switched to another app
  await tracker.tick();
  clock.time += 60000; // a minute away: not counted
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  clock.time += 10000;
  await tracker.tick();

  const record = await today();
  assert.equal(record.totalMs, 30000);
  assert.equal(record.segments.length, 2);
});

test('switching tabs or windows splits the time between the two pages', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  clock.time += 10000;
  chrome.world.window = makeWindow(true, 'https://b.example/', 'B'); // other window now in front
  await tracker.tick();
  clock.time += 5000;
  await tracker.tick();

  const record = await today();
  assert.deepEqual(record.segments.map((segment) => [segment.title, segment.e - segment.s]), [['A', 10000], ['B', 5000]]);
});

test('heartbeats on the same page grow one segment instead of adding many', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  for (let i = 0; i < 4; i += 1) {
    clock.time += 30000;
    await tracker.tick();
  }
  const record = await today();
  assert.equal(record.segments.length, 1);
  assert.equal(record.totalMs, 120000);
});

test('a long gap (sleep, or Chrome closed) is not counted', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  clock.time += MAX_GAP_MS + 1;
  await tracker.tick();
  assert.equal((await today()).totalMs, 0);
});

test('idle stops the count unless the tab is playing sound; a locked screen always stops it', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.idle = 'idle';
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  assert.equal((await tracker.tick()).why, 'idle');

  chrome.world.window = makeWindow(true, 'https://call.example/', 'Call', true);
  assert.equal((await tracker.tick()).why, 'counting');
  clock.time += 30000;

  chrome.world.idle = 'locked';
  assert.equal((await tracker.tick()).why, 'locked');
  clock.time += 30000;
  await tracker.tick();

  assert.equal((await today()).totalMs, 30000);
});

test('paused counts nothing', async () => {
  const { chrome, clock, tracker, today } = setUp();
  await saveSettings(chrome, { paused: true });
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  assert.equal((await tracker.tick()).why, 'paused');
  clock.time += 30000;
  await tracker.tick();
  assert.equal((await today()).totalMs, 0);
  assert.equal(chrome.badge.color, '#6e7781');
});

test('no browser window at all counts nothing and does not throw', async () => {
  const { tracker } = setUp();
  assert.equal((await tracker.tick()).why, 'background');
});

test('ticks fired at the same moment do not credit the same time twice', async () => {
  const { chrome, clock, tracker, today } = setUp();
  chrome.world.window = makeWindow(true, 'https://a.example/', 'A');
  await tracker.tick();
  clock.time += 30000;
  await Promise.all([tracker.tick(), tracker.tick(), tracker.tick()]);
  assert.equal((await today()).totalMs, 30000);
});

test('old days are deleted after the retention time', async () => {
  const { chrome, tracker } = setUp();
  await saveSettings(chrome, { retentionDays: 30 });
  await chrome.storage.local.set({
    'day:2026-10-01': { totalMs: 5, segments: [], details: {} },
    'day:2026-12-20': { totalMs: 5, segments: [], details: {} },
  });
  await tracker.tick();
  assert.equal(chrome.data.has('day:2026-10-01'), false);
  assert.equal(chrome.data.has('day:2026-12-20'), true);
});

test('saveDetails stores a trimmed description for today', async () => {
  const { tracker, today } = setUp();
  await tracker.saveDetails('https://a.example/', `  Hello\n  world ${'x'.repeat(300)}`);
  const text = (await today()).details['https://a.example/'];
  assert.equal(text.startsWith('Hello world x'), true);
  assert.equal(text.length, 200);
});

test('appendSegment starts a new segment after a break on the same page', () => {
  const record = { totalMs: 0, segments: [], details: {} };
  appendSegment(record, { s: 0, e: 1000, url: 'u', title: 't' });
  appendSegment(record, { s: 60000, e: 61000, url: 'u', title: 't' });
  assert.equal(record.segments.length, 2);
  assert.equal(record.totalMs, 2000);
});

test('formatBadge shows hours and minutes', () => {
  assert.equal(formatBadge(0), '0:00');
  assert.equal(formatBadge(3 * 3600000 + 7 * 60000 + 59000), '3:07');
});
