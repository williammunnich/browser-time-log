/**
 * tracker.js - the counting logic: which page is being looked at, and for how long.
 *
 * How it works: the tracker never keeps a running timer. Instead, every time
 * something happens (a tab switch, a window gaining or losing focus, the
 * user going idle, the 5-second check noticing a change, or the 30-second
 * heartbeat alarm) background.js calls tick(). Each tick does two things:
 *
 *   1. CREDIT: the time since the previous tick is added to the page that
 *      was being looked at during that stretch (saved in "state").
 *   2. LOOK: it asks Chrome what is in front of the user right now and saves
 *      that as the new "state" for the next tick to credit.
 *
 * Why this design: Chrome can stop an extension's background script at any
 * time and restart it later, so nothing held in memory survives. Keeping
 * "state" in storage makes every tick independent.
 *
 * A page counts only when ALL of these hold:
 *   - tracking is not paused
 *   - the screen is not locked
 *   - a Chrome window is the focused window of the whole computer
 *     (so Chrome sitting behind another app counts nothing)
 *   - the user touched mouse or keyboard within settings.idleSeconds,
 *     OR the tab is playing sound (a video call or a video)
 * Only the active tab of the one focused window counts, so several open
 * windows never count twice.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { dayKey } from './payperiod.js';
import {
  DEFAULT_SETTINGS, SETTINGS_KEY, STATE_KEY, getDay, pruneOldDays, saveDay,
} from './store.js';

/**
 * Longest stretch between two ticks that is still credited, in milliseconds.
 * The heartbeat ticks every 30 seconds, so a longer gap means the computer
 * slept or Chrome was closed, and that time must not be counted.
 */
export const MAX_GAP_MS = 120000;

/**
 * Two stretches on the same page closer together than this are stored as one
 * segment, in milliseconds.
 */
export const MERGE_GAP_MS = 1000;

/** Longest saved page description, in characters. */
export const MAX_DETAILS_LENGTH = 200;

/**
 * Add a stretch of active time to a day record. Extends the last segment
 * when it is the same page and continues straight on; otherwise starts a
 * new segment. Changes `record` in place.
 * @param {object} record - day record (see store.js)
 * @param {{s: number, e: number, url: string, title: string}} segment - the stretch to add
 * @returns {object} the same record
 */
export function appendSegment(record, segment) {
  const last = record.segments[record.segments.length - 1];
  const continuesLast = last
    && last.url === segment.url
    && last.title === segment.title
    && segment.s - last.e <= MERGE_GAP_MS;
  if (continuesLast) {
    last.e = segment.e;
  } else {
    record.segments.push({ ...segment });
  }
  record.totalMs += segment.e - segment.s;
  return record;
}

/**
 * Ask Chrome what the user is looking at right now.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {object} settings - current settings (see store.js)
 * @returns {Promise<{page: ({url: string, title: string, tabId: number}|null), why: string}>}
 *   `page` is the page to count, or null when nothing counts. `why` is
 *   "counting", or the reason nothing counts: "paused", "locked",
 *   "background" (Chrome is not the focused app), "no-page" or "idle".
 */
export async function findCurrentPage(chrome, settings) {
  if (settings.paused) return { page: null, why: 'paused' };

  // Chrome rejects idle thresholds under 15 seconds.
  const idleState = await chrome.idle.queryState(Math.max(15, Number(settings.idleSeconds) || 15));
  if (idleState === 'locked') return { page: null, why: 'locked' };

  let focusedWindow;
  try {
    focusedWindow = await chrome.windows.getLastFocused({ populate: true });
  } catch (error) {
    // Chrome throws when no browser window exists at all.
    return { page: null, why: 'background' };
  }
  // `focused` is false when another app (or the desktop) is in front.
  if (!focusedWindow || !focusedWindow.focused) return { page: null, why: 'background' };

  const tab = (focusedWindow.tabs || []).find((candidate) => candidate.active);
  if (!tab || !tab.url) return { page: null, why: 'no-page' };

  // Idle with sound playing still counts: watching a call or a video is looking.
  if (idleState === 'idle' && !tab.audible) return { page: null, why: 'idle' };

  return {
    page: { url: tab.url, title: tab.title || tab.url, tabId: tab.id },
    why: 'counting',
  };
}

/**
 * Format today's total for the toolbar badge, which fits about 4 characters.
 * @param {number} ms - active milliseconds
 * @returns {string} hours and minutes as "h:mm", for example "3:07"
 */
export function formatBadge(ms) {
  const totalMinutes = Math.floor(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * Create a tracker bound to a chrome API object.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {function(): number} [now] - returns the current time in ms; tests pass a fake clock
 * @returns {{tick: function(): Promise<object>, saveDetails: function(string, string): Promise<void>}}
 *   tick() credits elapsed time and returns the new state;
 *   saveDetails(url, text) stores a page's short description for today.
 */
export function createTracker(chrome, now = () => Date.now()) {
  // Events can arrive while an earlier tick is still reading or writing
  // storage. Running jobs strictly one after another stops two ticks from
  // crediting the same stretch twice or overwriting each other's day record.
  let queue = Promise.resolve();

  /**
   * Run a job after all earlier jobs have finished.
   * @param {function(): Promise<*>} job - the work to do
   * @returns {Promise<*>} the job's result
   */
  function enqueue(job) {
    const result = queue.then(job);
    queue = result.catch(() => {}); // one failed job must not block later ones
    return result;
  }

  /**
   * Show today's total on the toolbar icon: green while counting, grey otherwise.
   * @param {number} totalMs - today's active time
   * @param {boolean} counting - whether time is being counted right now
   * @returns {Promise<void>}
   */
  async function updateBadge(totalMs, counting) {
    if (!chrome.action) return;
    await chrome.action.setBadgeText({ text: formatBadge(totalMs) });
    await chrome.action.setBadgeBackgroundColor({ color: counting ? '#1a7f37' : '#6e7781' });
  }

  /**
   * One credit-then-look step (see the file header).
   * @returns {Promise<object>} the new state: { lastTick, cur, why, lastPruneDay }
   */
  async function doTick() {
    const time = now();
    const stored = await chrome.storage.local.get([STATE_KEY, SETTINGS_KEY]);
    const settings = { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] || {}) };
    const previous = stored[STATE_KEY] || { lastTick: time, cur: null, why: 'starting' };

    // 1. CREDIT the stretch since the previous tick to the page seen then.
    const elapsed = time - previous.lastTick;
    if (previous.cur && elapsed > 0 && elapsed <= MAX_GAP_MS) {
      // A stretch that crosses midnight goes to the day it started on;
      // stretches are at most MAX_GAP_MS long, so the error is tiny.
      const key = dayKey(new Date(previous.lastTick));
      const record = await getDay(chrome, key);
      appendSegment(record, {
        s: previous.lastTick, e: time, url: previous.cur.url, title: previous.cur.title,
      });
      await saveDay(chrome, key, record);
    }

    // 2. LOOK at what is in front of the user now.
    const found = await findCurrentPage(chrome, settings);
    const today = dayKey(new Date(time));
    const state = {
      lastTick: time, cur: found.page, why: found.why, lastPruneDay: previous.lastPruneDay,
    };

    // Once per day, delete history older than the retention setting.
    if (state.lastPruneDay !== today) {
      await pruneOldDays(chrome, Number(settings.retentionDays), new Date(time));
      state.lastPruneDay = today;
    }

    await chrome.storage.local.set({ [STATE_KEY]: state });
    const todayRecord = await getDay(chrome, today);
    await updateBadge(todayRecord.totalMs, found.page !== null);
    return state;
  }

  /**
   * Store a page's short description in today's record.
   * @param {string} url - the page address, as stored in segments
   * @param {string} text - the description; trimmed to MAX_DETAILS_LENGTH
   * @returns {Promise<void>}
   */
  async function doSaveDetails(url, text) {
    const cleaned = String(text || '').replace(/\s+/g, ' ').trim().slice(0, MAX_DETAILS_LENGTH);
    if (!cleaned) return;
    const key = dayKey(new Date(now()));
    const record = await getDay(chrome, key);
    if (record.details[url] === cleaned) return;
    record.details[url] = cleaned;
    await saveDay(chrome, key, record);
  }

  return {
    tick: () => enqueue(doTick),
    saveDetails: (url, text) => enqueue(() => doSaveDetails(url, text)),
  };
}
