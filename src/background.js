/**
 * background.js - the extension's service worker (its always-on part).
 *
 * This file only wires Chrome's events to the tracker; the counting rules
 * are in lib/tracker.js. Three things make the tracker look again:
 *   1. Chrome's events (tab switched, window focus changed, idle, ...)
 *   2. a quick check every 5 seconds (poll), because event 1 is sometimes
 *      not sent when the user switches to another app
 *   3. a 30-second alarm (the heartbeat), which also restarts this script
 *      if Chrome ever stops it
 * Chrome may stop and restart this script at any time, so nothing that
 * matters is kept in memory; it is all in storage.
 *
 * It starts by itself when Chrome starts. There is nothing to switch on.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { getSettings, SETTINGS_KEY } from './lib/store.js';
import { createTracker, findCurrentPage } from './lib/tracker.js';

/** Name of the repeating alarm that keeps time flowing while nothing else happens. */
const HEARTBEAT_ALARM = 'heartbeat';

/** Minutes between heartbeats. 0.5 (30 seconds) is the shortest Chrome allows. */
const HEARTBEAT_MINUTES = 0.5;

/**
 * Milliseconds between the quick checks done by poll() below.
 * This is the most time that can be credited wrongly when Chrome fails to
 * send an event (see poll()).
 */
const POLL_MS = 5000;

const tracker = createTracker(chrome);

/**
 * What the last tick or poll saw in front of the user, as one string (see
 * describeView). Only a shortcut to skip needless ticks: it is lost when
 * Chrome restarts this script, and that is harmless.
 */
let lastView = null;

/**
 * Put "what is in front" into one comparable string.
 * @param {{url: string, title: string}|null} page - the page being counted, or null
 * @param {string} why - the reason from findCurrentPage
 * @returns {string} the page's address and title, or the reason nothing counts
 */
function describeView(page, why) {
  return page ? `${page.url}\n${page.title}` : why;
}

/**
 * Run a tick and never let an error escape (an uncaught error in an event
 * handler would only show up in the service worker console).
 * @returns {Promise<object|undefined>} the tracker state, or undefined on error
 */
async function safeTick() {
  try {
    const state = await tracker.tick();
    lastView = describeView(state.cur, state.why);
    return state;
  } catch (error) {
    console.error('Browser Time Log: tick failed', error);
    return undefined;
  }
}

/**
 * Quick check, every POLL_MS, of whether what is in front has changed; if
 * so, tick.
 *
 * Why this exists: Chrome does not always send windows.onFocusChanged when
 * the user switches to another app (seen on macOS, Chrome 160, 2026-12-22:
 * no event at all in either direction). Without this check, time kept
 * being credited to the page until the next 30-second heartbeat.
 *
 * Side effect, on purpose: the API calls made here count as activity, so
 * Chrome keeps this script running instead of stopping it after 30 quiet
 * seconds. If Chrome stops it anyway, the heartbeat alarm restarts it.
 * @returns {Promise<void>}
 */
async function poll() {
  try {
    const found = await findCurrentPage(chrome, await getSettings(chrome));
    if (describeView(found.page, found.why) !== lastView) await safeTick();
  } catch (error) {
    console.error('Browser Time Log: poll failed', error);
  }
}

/**
 * Make sure the heartbeat alarm exists and the idle timer matches the
 * settings. Safe to call any number of times.
 * @returns {Promise<void>}
 */
async function setUp() {
  const existing = await chrome.alarms.get(HEARTBEAT_ALARM);
  if (!existing) {
    await chrome.alarms.create(HEARTBEAT_ALARM, { periodInMinutes: HEARTBEAT_MINUTES });
  }
  const settings = await getSettings(chrome);
  // This sets when chrome.idle.onStateChanged fires; 15 seconds is Chrome's minimum.
  chrome.idle.setDetectionInterval(Math.max(15, Number(settings.idleSeconds) || 15));
  await safeTick();
}

/**
 * Runs inside the web page (not in this script) to read a short description
 * of it. Must be self-contained: Chrome copies only this function's text
 * into the page.
 * @returns {string} the page's meta description, or its first heading, or ""
 */
function readPageDetails() {
  const meta = document.querySelector('meta[name="description"], meta[property="og:description"]');
  const fromMeta = meta && meta.getAttribute('content');
  if (fromMeta && fromMeta.trim()) return fromMeta.trim().slice(0, 200);
  const heading = document.querySelector('h1');
  return heading ? heading.textContent.trim().slice(0, 200) : '';
}

/**
 * Save a short description of a page that just finished loading, if the
 * user turned that option on and granted the "all sites" permission.
 * @param {chrome.tabs.Tab} tab - the tab that finished loading
 * @returns {Promise<void>}
 */
async function captureDetails(tab) {
  try {
    if (!tab.url || !/^https?:/.test(tab.url)) return;
    const settings = await getSettings(chrome);
    if (!settings.captureDetails || settings.paused) return;
    const allowed = await chrome.permissions.contains({ origins: ['<all_urls>'] });
    if (!allowed) return;
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPageDetails,
    });
    const text = results && results[0] && results[0].result;
    if (text) await tracker.saveDetails(tab.url, text);
  } catch (error) {
    // Some pages (the Chrome Web Store, PDF viewer) refuse scripts. That is fine.
  }
}

// --- Start-up -------------------------------------------------------------

chrome.runtime.onInstalled.addListener(setUp);
chrome.runtime.onStartup.addListener(setUp);
// Also on every wake-up of this script, in case the alarm was ever lost.
setUp();
setInterval(poll, POLL_MS);

// --- Events that change what the user is looking at -------------------------

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === HEARTBEAT_ALARM) safeTick();
});

// The user switched tabs inside a window.
chrome.tabs.onActivated.addListener(safeTick);

// A tab went to a new address, got a new title, or started/stopped playing sound.
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if ('url' in changeInfo || 'title' in changeInfo || 'audible' in changeInfo) safeTick();
  if (changeInfo.status === 'complete') captureDetails(tab);
});

chrome.tabs.onRemoved.addListener(safeTick);

// Another window, or another app (windowId is then WINDOW_ID_NONE), came to the front.
chrome.windows.onFocusChanged.addListener(safeTick);

// The user went idle, came back, or locked the screen.
chrome.idle.onStateChanged.addListener(safeTick);

// Settings changed on the export page or in the popup (for example Pause).
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && SETTINGS_KEY in changes) setUp();
});

// The popup and the export page send {type: "tick"} before reading data so
// the numbers they show include the last few seconds.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message && message.type === 'tick') {
    safeTick().then((state) => sendResponse(state || null));
    return true; // keeps the reply channel open until the tick finishes
  }
  return false;
});
