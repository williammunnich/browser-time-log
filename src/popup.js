/**
 * popup.js - behaviour of the toolbar popup (popup.html).
 *
 * Reads today's record and the tracker state from storage and shows them.
 * Page titles come from web sites, so they are always put on the page with
 * textContent (never innerHTML) to keep them from being treated as HTML.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { dayKey } from './lib/payperiod.js';
import { formatDuration, summarizeDay } from './lib/report.js';
import { getDay, getSettings, saveSettings } from './lib/store.js';

/** How many of today's pages the popup lists. */
const TOP_PAGE_COUNT = 5;

/** Plain-language text for each reason nothing is being counted (see tracker.js). */
const WHY_TEXT = {
  paused: 'Paused',
  locked: 'Not counting: screen locked',
  background: 'Not counting: browser is in the background',
  'no-page': 'Not counting: no page in front',
  idle: 'Not counting: idle',
  starting: 'Starting',
};

/**
 * Ask the background script to credit time up to this moment.
 * @returns {Promise<object|null>} the tracker state, or null if it did not answer
 */
async function requestTick() {
  try {
    return await chrome.runtime.sendMessage({ type: 'tick' });
  } catch (error) {
    return null; // the background script was restarting; show what is stored
  }
}

/**
 * Fill the popup with current numbers.
 * @returns {Promise<void>}
 */
async function render() {
  const state = await requestTick();
  const settings = await getSettings(chrome);
  const record = await getDay(chrome, dayKey(new Date()));
  const summary = summarizeDay(record, settings);

  document.getElementById('total').textContent = formatDuration(summary.totalMs);

  const counting = Boolean(state && state.cur);
  document.getElementById('dot').classList.toggle('on', counting);
  document.getElementById('status').textContent = counting
    ? `Counting: ${state.cur.title}`
    : WHY_TEXT[(state && state.why) || 'starting'] || 'Not counting';

  const list = document.getElementById('top-pages');
  list.replaceChildren();
  for (const page of summary.pages.slice(0, TOP_PAGE_COUNT)) {
    const item = document.createElement('li');
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = formatDuration(page.ms);
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = page.title;
    title.title = `${page.title}\n${page.url}`;
    item.append(time, title);
    list.append(item);
  }

  document.getElementById('pause').textContent = settings.paused ? 'Resume' : 'Pause';
}

document.getElementById('pause').addEventListener('click', async () => {
  const settings = await getSettings(chrome);
  await saveSettings(chrome, { paused: !settings.paused });
  await render();
});

document.getElementById('open-report').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

render();
