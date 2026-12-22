/**
 * report.test.js - tests of the summaries and export text built by
 * src/lib/report.js. Run with `npm test`.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCsv, buildJson, buildMarkdown, csvField, exportUrl, formatClock, formatDuration,
  formatHours, markdownCell, siteOf, summarizeDay,
} from '../src/lib/report.js';

/**
 * Milliseconds for a clock time on 21 December 2026 (a Monday), local time.
 * @param {number} hour - hour, 0-23
 * @param {number} minute - minute
 * @param {number} [second] - second
 * @returns {number} time in ms
 */
function at(hour, minute, second = 0) {
  return new Date(2026, 11, 21, hour, minute, second).getTime();
}

/** A sample day: a document, a 2-second flick to mail, the document again, then mail. */
const RECORD = {
  totalMs: 0,
  segments: [
    { s: at(9, 0), e: at(9, 30), url: 'https://docs.example/d/1?tab=2#top', title: 'Plan | Docs' },
    { s: at(9, 30), e: at(9, 30, 2), url: 'https://mail.example/inbox', title: 'Inbox' },
    { s: at(9, 30, 2), e: at(9, 45), url: 'https://docs.example/d/1?tab=3', title: 'Plan | Docs' },
    { s: at(10, 0), e: at(10, 15), url: 'https://mail.example/inbox', title: 'Inbox' },
  ],
  details: { 'https://docs.example/d/1?tab=2#top': 'The quarterly plan' },
};

const SETTINGS = {
  urlDetail: 'path', minSeconds: 5, includeTimeline: true, includeInstructions: true,
  codingInstructions: 'Round to quarter hours.',
};

test('formatting helpers', () => {
  assert.equal(formatDuration(42000), '42s');
  assert.equal(formatDuration(450000), '7m 30s');
  assert.equal(formatDuration(7500000), '2h 05m');
  assert.equal(formatHours(4500000), '1.25');
  assert.equal(formatClock(at(9, 5)), '09:05');
  assert.equal(siteOf('https://mail.example/inbox'), 'mail.example');
  assert.equal(siteOf('chrome://extensions/'), 'chrome');
  assert.equal(siteOf('chrome-extension://abcdefgh/src/report.html'), 'chrome-extension');
  assert.equal(siteOf('not an address'), 'unknown');
});

test('exportUrl shows only the chosen amount of the address', () => {
  const url = 'https://docs.example/d/1?patient=123#top';
  assert.equal(exportUrl(url, 'full'), url);
  assert.equal(exportUrl(url, 'path'), 'https://docs.example/d/1');
  assert.equal(exportUrl(url, 'site'), 'docs.example');
});

test('summarizeDay groups pages, keeps the full total and hides short flicks from the timeline', () => {
  const summary = summarizeDay(RECORD, SETTINGS);
  assert.equal(summary.totalMs, 60 * 60000);

  // Both document segments share one row because the query is dropped.
  assert.equal(summary.pages[0].title, 'Plan | Docs');
  assert.equal(summary.pages[0].ms, 45 * 60000 - 2000);
  assert.equal(summary.pages[0].visits, 2);
  assert.equal(summary.pages[0].details, 'The quarterly plan');
  assert.equal(summary.pages[1].ms, 15 * 60000 + 2000);

  // The 2-second flick is left out, so the two document stretches join into one row.
  assert.equal(summary.timeline.length, 2);
  assert.equal(summary.timeline[0].start, at(9, 0));
  assert.equal(summary.timeline[0].end, at(9, 45));
  assert.equal(summary.timeline[0].ms, 45 * 60000 - 2000);
});

test('a title that is just the address (page still loading) does not leak the query', () => {
  const record = {
    totalMs: 0,
    details: {},
    segments: [
      { s: at(9, 0), e: at(9, 1), url: 'https://docs.example/d/1?secret=9', title: 'docs.example/d/1?secret=9' },
      { s: at(9, 1), e: at(9, 2), url: 'https://docs.example/d/1?secret=9', title: 'https://docs.example/d/1?secret=9' },
    ],
  };
  const summary = summarizeDay(record, SETTINGS);
  assert.equal(summary.pages.length, 1);
  assert.equal(summary.pages[0].title, 'https://docs.example/d/1');
  assert.equal(JSON.stringify(summary).includes('secret'), false);
});

test('with full addresses, different queries are different pages', () => {
  const summary = summarizeDay(RECORD, { ...SETTINGS, urlDetail: 'full' });
  assert.equal(summary.pages.length, 3);
});

test('markdownCell and csvField neutralize awkward text', () => {
  assert.equal(markdownCell('a | b\nc'), 'a \\| b c');
  assert.equal(csvField('plain'), 'plain');
  assert.equal(csvField('a, "b"'), '"a, ""b"""');
  assert.equal(csvField('=SUM(A1)'), "'=SUM(A1)");
});

test('buildMarkdown has instructions, totals, pages and timeline', () => {
  const text = buildMarkdown({
    days: [{ key: '2026-12-21', record: RECORD }, { key: '2026-12-22', record: { totalMs: 0, segments: [], details: {} } }],
    from: '2026-12-21', to: '2026-12-22', settings: SETTINGS, generatedAt: '2026-12-22 14:00',
  });
  assert.match(text, /^# Browser time log: 2026-12-21 to 2026-12-22/);
  assert.match(text, /## How to code this time\n\nRound to quarter hours\./);
  assert.match(text, /\| 2026-12-21 \| Monday \| 1h 00m \| 1\.00 \|/);
  assert.match(text, /\| 2026-12-22 \| Tuesday \| 0s \| 0\.00 \|/);
  assert.match(text, /\| 44m 58s \| docs\.example \| Plan \\\| Docs \| 2 \| The quarterly plan \| https:\/\/docs\.example\/d\/1 \|/);
  assert.match(text, /\| 09:00 \| 09:45 \| 44m 58s \| docs\.example \| Plan \\\| Docs \|/);
  // A day with no time gets a totals row but no section of its own.
  assert.doesNotMatch(text, /## 2026-12-22/);
});

test('buildMarkdown leaves out instructions and timeline when switched off', () => {
  const text = buildMarkdown({
    days: [{ key: '2026-12-21', record: RECORD }],
    from: '2026-12-21', to: '2026-12-21',
    settings: { ...SETTINGS, includeInstructions: false, includeTimeline: false },
    generatedAt: 'now',
  });
  assert.doesNotMatch(text, /How to code/);
  assert.doesNotMatch(text, /Timeline/);
});

test('buildCsv gives a header and one row per timeline stretch', () => {
  const lines = buildCsv({ days: [{ key: '2026-12-21', record: RECORD }], settings: SETTINGS }).trim().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'date,weekday,start,end,active_seconds,active_hours,site,title,address,details');
  assert.equal(lines[1], '2026-12-21,Monday,09:00,09:45,2698,0.75,docs.example,Plan | Docs,https://docs.example/d/1,The quarterly plan');
});

test('buildJson is valid JSON with totals in seconds', () => {
  const data = JSON.parse(buildJson({
    days: [{ key: '2026-12-21', record: RECORD }],
    from: '2026-12-21', to: '2026-12-21', settings: SETTINGS, generatedAt: 'now',
  }));
  assert.equal(data.totalActiveSeconds, 3600);
  assert.equal(data.days[0].pages[0].address, 'https://docs.example/d/1');
  assert.equal(data.days[0].timeline.length, 2);
});
