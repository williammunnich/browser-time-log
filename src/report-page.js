/**
 * report-page.js - behaviour of the "Export and settings" page (report.html).
 *
 * Two jobs:
 *   1. Export: read the chosen days from storage, build the text with
 *      lib/report.js, show it in the preview box, and download or copy it.
 *   2. Settings: every input whose id matches a setting name (see
 *      DEFAULT_SETTINGS in lib/store.js) is loaded on start and saved the
 *      moment it changes. There is no Save button.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { dayKey, dayKeysInRange, parseDayKey, periodContaining, presetRange } from './lib/payperiod.js';
import { buildCsv, buildJson, buildMarkdown, formatDuration } from './lib/report.js';
import {
  DEFAULT_SETTINGS, deleteAllDays, getDays, getSettings, listDayKeys, saveSettings,
} from './lib/store.js';

/** Longest range one export may cover, in days, so a typo cannot freeze the page. */
const MAX_RANGE_DAYS = 400;

/** File extension and MIME type for each export format. */
const FORMATS = {
  md: { extension: 'md', mime: 'text/markdown' },
  csv: { extension: 'csv', mime: 'text/csv' },
  json: { extension: 'json', mime: 'application/json' },
};

/** Ids of the inputs that are settings. Each id is also the setting's name. */
const SETTING_IDS = [
  'payType', 'payAnchor', 'payMonthStartDay', 'codingInstructions', 'includeInstructions',
  'idleSeconds', 'minSeconds', 'urlDetail', 'includeTimeline', 'captureDetails',
  'retentionDays', 'paused',
];

/** The settings as last loaded or saved. */
let settings = { ...DEFAULT_SETTINGS };

/**
 * Shorthand for document.getElementById.
 * @param {string} id - element id
 * @returns {HTMLElement} the element
 */
function el(id) {
  return document.getElementById(id);
}

/**
 * Show a short message under the export buttons.
 * @param {string} text - the message; "" clears it
 * @returns {void}
 */
function notify(text) {
  el('notice').textContent = text;
}

/**
 * Read one setting's value from its input, in the right type.
 * @param {string} id - the setting name / input id
 * @returns {string|number|boolean} the value to store
 */
function readInput(id) {
  const input = el(id);
  if (input.type === 'checkbox') return input.checked;
  if (input.type === 'number') {
    const number = Number(input.value);
    const min = Number(input.min);
    const max = Number(input.max);
    // Fall back to the default for empty or non-numeric input, then keep within the allowed range.
    return Math.min(max, Math.max(min, Number.isFinite(number) && input.value !== '' ? number : DEFAULT_SETTINGS[id]));
  }
  return input.value;
}

/**
 * Put the loaded settings into their inputs.
 * @returns {void}
 */
function fillInputs() {
  for (const id of SETTING_IDS) {
    const input = el(id);
    if (input.type === 'checkbox') input.checked = Boolean(settings[id]);
    else input.value = settings[id];
  }
}

/**
 * Show only the pay period inputs that apply to the chosen schedule, and
 * show the dates of the current period so the user can check the setting.
 * @returns {void}
 */
function renderPayPeriod() {
  for (const element of document.querySelectorAll('[data-for-pay]')) {
    element.hidden = !element.dataset.forPay.split(' ').includes(settings.payType);
  }
  try {
    const period = periodContaining(new Date(), settings);
    el('period-now').textContent = `${dayKey(period.start)} to ${dayKey(period.end)}`;
  } catch (error) {
    el('period-now').textContent = 'Set a valid first day above';
  }
}

/**
 * Rebuild the preview from the chosen range and format.
 * @returns {Promise<void>}
 */
async function renderPreview() {
  notify('');
  const from = el('from').value;
  const to = el('to').value;
  let keys;
  try {
    keys = dayKeysInRange(from, to);
  } catch (error) {
    el('preview').value = '';
    el('range-total').textContent = 'Choose a From and a To date.';
    return;
  }
  if (keys.length === 0) {
    el('preview').value = '';
    el('range-total').textContent = 'The From date is after the To date.';
    return;
  }
  if (keys.length > MAX_RANGE_DAYS) {
    el('preview').value = '';
    el('range-total').textContent = `Choose a range of ${MAX_RANGE_DAYS} days or fewer.`;
    return;
  }

  const days = await getDays(chrome, keys);
  const now = new Date();
  const generatedAt = `${dayKey(now)} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const input = { days, from, to, settings, generatedAt };
  const format = el('format').value;
  if (format === 'csv') el('preview').value = buildCsv(input);
  else if (format === 'json') el('preview').value = buildJson(input);
  else el('preview').value = buildMarkdown(input);

  const totalMs = days.reduce((sum, day) => sum + (day.record.totalMs || 0), 0);
  el('range-total').textContent = `${keys.length} day${keys.length === 1 ? '' : 's'}, ${formatDuration(totalMs)} active`;
}

/**
 * Set the From and To dates from a preset button and refresh the preview.
 * @param {string} preset - "today", "yesterday", "this-period" or "last-period"
 * @returns {Promise<void>}
 */
async function applyPreset(preset) {
  try {
    const range = presetRange(preset, new Date(), settings);
    el('from').value = range.from;
    el('to').value = range.to;
  } catch (error) {
    notify('Set the pay period below first.');
    return;
  }
  for (const button of document.querySelectorAll('#presets button')) {
    button.classList.toggle('selected', button.dataset.preset === preset);
  }
  await renderPreview();
}

/**
 * Say how much is stored, in the "Stored data" section.
 * @returns {Promise<void>}
 */
async function renderStoredSummary() {
  const keys = await listDayKeys(chrome);
  el('stored-summary').textContent = keys.length === 0
    ? 'No recorded time yet.'
    : `${keys.length} day${keys.length === 1 ? '' : 's'} recorded, from ${keys[0]} to ${keys[keys.length - 1]}.`;
}

/**
 * Handle a change to one settings input: validate, save, refresh.
 * @param {string} id - the setting name / input id
 * @returns {Promise<void>}
 */
async function onSettingChanged(id) {
  let value = readInput(id);

  if (id === 'payAnchor') {
    try {
      parseDayKey(value);
    } catch (error) {
      return; // the date box is empty or half typed; keep the old value
    }
  }

  if (id === 'captureDetails' && value === true) {
    // Chrome shows its own permission question here. It must be asked
    // directly from the click, which is why it happens in this handler.
    const granted = await chrome.permissions.request({ origins: ['<all_urls>'] });
    if (!granted) {
      value = false;
      el(id).checked = false;
    }
  }

  settings = await saveSettings(chrome, { [id]: value });
  if (el(id).type === 'number') el(id).value = value; // show the corrected number
  renderPayPeriod();
  await renderPreview();
}

/**
 * Save the preview text as a file in the Downloads folder.
 * @returns {void}
 */
function download() {
  const format = FORMATS[el('format').value];
  const from = el('from').value;
  const to = el('to').value;
  const name = `browser-time-${from === to ? from : `${from}_to_${to}`}.${format.extension}`;
  const blobUrl = URL.createObjectURL(new Blob([el('preview').value], { type: `${format.mime};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = name;
  link.click();
  URL.revokeObjectURL(blobUrl);
  notify(`Saved ${name} to your Downloads folder.`);
}

/**
 * Start the page: load settings, wire up every control, show today's data.
 * @returns {Promise<void>}
 */
async function start() {
  // Ask the background script to credit time up to now, so today is complete.
  try {
    await chrome.runtime.sendMessage({ type: 'tick' });
  } catch (error) {
    // The background script was restarting; the stored data is still shown.
  }

  settings = await getSettings(chrome);
  fillInputs();
  renderPayPeriod();

  for (const id of SETTING_IDS) {
    el(id).addEventListener('change', () => onSettingChanged(id));
  }
  for (const button of document.querySelectorAll('#presets button')) {
    button.addEventListener('click', () => applyPreset(button.dataset.preset));
  }
  for (const id of ['from', 'to']) {
    el(id).addEventListener('change', () => {
      for (const button of document.querySelectorAll('#presets button')) button.classList.remove('selected');
      renderPreview();
    });
  }
  el('format').addEventListener('change', renderPreview);
  el('download').addEventListener('click', download);
  el('copy').addEventListener('click', async () => {
    await navigator.clipboard.writeText(el('preview').value);
    notify('Copied.');
  });
  el('delete-all').addEventListener('click', async () => {
    // Two clicks instead of a confirm() box, which Chrome can suppress on extension pages.
    const button = el('delete-all');
    if (button.dataset.armed !== 'yes') {
      button.dataset.armed = 'yes';
      button.textContent = 'Click again to delete everything for good';
      return;
    }
    await deleteAllDays(chrome);
    button.dataset.armed = '';
    button.textContent = 'Delete all recorded time';
    await renderStoredSummary();
    await renderPreview();
  });

  await renderStoredSummary();
  await applyPreset('this-period');
}

start();
