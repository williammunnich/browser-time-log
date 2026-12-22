/**
 * gemini.test.js - tests of the pure parts of src/lib/gemini.js. The part
 * that runs inside a web page (fillAskBox) is checked in a real Chrome by
 * tools/browser-check.mjs. Run with `npm test`.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildGeminiPrompt, originPattern } from '../src/lib/gemini.js';
import { DEFAULT_SETTINGS } from '../src/lib/store.js';

test('buildGeminiPrompt puts the request first, fills in the dates, then the log', () => {
  const text = buildGeminiPrompt({
    instructions: 'Sheet for {from} to {to}. Again: {from}.',
    from: '2026-12-07', to: '2026-12-20', markdown: '# Browser time log\n\nrows\n',
  });
  assert.equal(text, 'Sheet for 2026-12-07 to 2026-12-20. Again: 2026-12-07.\n\n----- BROWSER TIME LOG -----\n\n# Browser time log\n\nrows\n');
});

test('the default request asks for the columns and the shared drive rules', () => {
  const text = buildGeminiPrompt({
    instructions: DEFAULT_SETTINGS.geminiInstructions, from: 'A', to: 'B', markdown: 'log',
  });
  assert.match(text, /pay period A to B/);
  assert.match(text, /company shared drive/);
  assert.match(text, /Google Calendar/);
  assert.match(text, /Date, Start, Stop, Total \(hours\), Description, Code, Notes/);
});

test('originPattern gives the site permission pattern and rejects non-web addresses', () => {
  assert.equal(originPattern('https://drive.google.com/drive/ai'), 'https://drive.google.com/*');
  assert.throws(() => originPattern('chrome://settings'));
  assert.throws(() => originPattern('not an address'));
});
