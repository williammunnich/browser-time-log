/**
 * store.js - where the extension keeps its data, and the default settings.
 *
 * All data lives in chrome.storage.local, on this computer only. Nothing is
 * sent anywhere. The keys are:
 *
 *   "settings"        the user's settings (see DEFAULT_SETTINGS)
 *   "state"           what the tracker was counting at its last check
 *                     (see tracker.js)
 *   "day:YYYY-MM-DD"  one record per local calendar day:
 *                     {
 *                       totalMs: number,          // active time that day
 *                       segments: [               // stretches of active time, in order
 *                         { s: startMs, e: endMs, url: string, title: string }
 *                       ],
 *                       details: { [url]: string } // optional short page description
 *                     }
 *
 * Every function takes the `chrome` object as its first argument instead of
 * using the global, so the Node tests can pass in a fake.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { addDays, dayKey } from './payperiod.js';

/** Storage key of the settings object. */
export const SETTINGS_KEY = 'settings';

/** Storage key of the tracker's saved state. */
export const STATE_KEY = 'state';

/** Prefix of the per-day storage keys. */
export const DAY_PREFIX = 'day:';

/**
 * Settings used until the user changes them on the export page.
 * - paused: true stops all counting.
 * - idleSeconds: seconds without mouse or keyboard before time stops counting.
 * - minSeconds: exports leave out timeline rows shorter than this.
 * - urlDetail: how much of each address an export shows: "full", "path"
 *   (no ?query or #fragment, which can hold private ids) or "site".
 * - captureDetails: also save each page's short description (needs the
 *   optional "all sites" permission).
 * - retentionDays: days of history to keep; 0 keeps everything.
 * - payType / payAnchor / payMonthStartDay: the pay schedule (see payperiod.js).
 * - codingInstructions: the user's own text on how to code time, put at the
 *   top of Markdown exports when includeInstructions is true.
 * - includeTimeline: put the minute-by-minute timeline in Markdown exports.
 * - geminiUrl: the page the "Open in Gemini" button opens.
 * - geminiInstructions: the request put above the time log for Gemini;
 *   "{from}" and "{to}" become the first and last day of the export.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  paused: false,
  idleSeconds: 180,
  minSeconds: 5,
  urlDetail: 'path',
  captureDetails: false,
  retentionDays: 120,
  payType: 'biweekly',
  payAnchor: '2026-01-05',
  payMonthStartDay: 1,
  codingInstructions: '',
  includeInstructions: true,
  includeTimeline: true,
  geminiUrl: 'https://drive.google.com/drive/ai',
  geminiInstructions: [
    'Make a spreadsheet (a Google Sheet) of my work time for the pay period {from} to {to}, from the browser time log below.',
    '',
    '1. First look in the company shared drive for the documents that explain how time has to be coded, and follow those rules. Tell me which documents you used.',
    '2. One row per block of work, in time order, with these columns: Date, Start, Stop, Total (hours), Description, Code, Notes.',
    '3. Description: a short plain description of the work, worked out from the page titles.',
    '4. Code: how the row is coded under those rules. If you cannot tell, leave it empty and say why in Notes.',
    '5. Notes: the sites the row is based on and the time spent on each.',
    '6. Check my Google Calendar for the same dates and cross-reference it with the log. In-person work (meetings, visits, appointments) does not show up in a browser log. Add a row for each calendar event that the log does not already cover, and write "from calendar" in its Notes. Where an event and browser time overlap, make one row, not two, and mention the event in Notes.',
    '7. After the rows, add totals per day and per code.',
    '8. Use only time that is in the log or on the calendar. Do not add or stretch time. List anything you were unsure about under the sheet.',
  ].join('\n'),
});

/**
 * Read the settings, with defaults filled in for anything not saved yet.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @returns {Promise<object>} the full settings object
 */
export async function getSettings(chrome) {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored[SETTINGS_KEY] || {}) };
}

/**
 * Save changed settings on top of the current ones.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {object} changes - only the settings to change
 * @returns {Promise<object>} the full settings object after the change
 */
export async function saveSettings(chrome, changes) {
  const settings = { ...(await getSettings(chrome)), ...changes };
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  return settings;
}

/**
 * Make an empty day record.
 * @returns {{totalMs: number, segments: object[], details: object}} a new record
 */
export function emptyDay() {
  return { totalMs: 0, segments: [], details: {} };
}

/**
 * Read one day's record.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {string} key - day key "YYYY-MM-DD"
 * @returns {Promise<object>} the saved record, or an empty one
 */
export async function getDay(chrome, key) {
  const storageKey = DAY_PREFIX + key;
  const stored = await chrome.storage.local.get(storageKey);
  return stored[storageKey] || emptyDay();
}

/**
 * Save one day's record.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {string} key - day key "YYYY-MM-DD"
 * @param {object} record - the day record to store
 * @returns {Promise<void>}
 */
export async function saveDay(chrome, key, record) {
  await chrome.storage.local.set({ [DAY_PREFIX + key]: record });
}

/**
 * Read several days at once.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {string[]} keys - day keys to read
 * @returns {Promise<{key: string, record: object}[]>} one entry per key, in the same order
 */
export async function getDays(chrome, keys) {
  const stored = await chrome.storage.local.get(keys.map((key) => DAY_PREFIX + key));
  return keys.map((key) => ({ key, record: stored[DAY_PREFIX + key] || emptyDay() }));
}

/**
 * List the day keys that have saved data.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @returns {Promise<string[]>} day keys, oldest first
 */
export async function listDayKeys(chrome) {
  // getKeys() (Chrome 130+) avoids loading every record; older Chrome reads everything.
  const allKeys = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  return allKeys
    .filter((key) => key.startsWith(DAY_PREFIX))
    .map((key) => key.slice(DAY_PREFIX.length))
    .sort();
}

/**
 * Delete day records older than the retention setting.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @param {number} retentionDays - days to keep; 0 or less keeps everything
 * @param {Date} today - the current day
 * @returns {Promise<string[]>} the day keys that were deleted
 */
export async function pruneOldDays(chrome, retentionDays, today) {
  if (!(retentionDays > 0)) return [];
  const oldestKept = dayKey(addDays(today, -retentionDays));
  // Day keys sort the same way as dates, so a string comparison is enough.
  const expired = (await listDayKeys(chrome)).filter((key) => key < oldestKept);
  if (expired.length > 0) {
    await chrome.storage.local.remove(expired.map((key) => DAY_PREFIX + key));
  }
  return expired;
}

/**
 * Delete every saved day. Settings are kept.
 * @param {object} chrome - the chrome API object (or a test fake)
 * @returns {Promise<number>} how many days were deleted
 */
export async function deleteAllDays(chrome) {
  const keys = await listDayKeys(chrome);
  await chrome.storage.local.remove([...keys.map((key) => DAY_PREFIX + key), STATE_KEY]);
  return keys.length;
}
