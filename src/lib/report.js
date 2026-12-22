/**
 * report.js - turns saved day records into summaries and export files.
 *
 * Pure functions only (no browser APIs), shared by the popup, the export
 * page and the Node tests. The flow is:
 *
 *   day record (store.js)  --summarizeDay-->  { pages, timeline, totalMs }
 *   summaries              --buildMarkdown / buildCsv / buildJson-->  text
 *
 * The Markdown export is the one meant for pasting into an AI assistant: it
 * starts with the user's own coding instructions, then gives per-day totals,
 * a table of pages and a timeline.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

import { parseDayKey } from './payperiod.js';

/**
 * Two timeline rows for the same page that are closer together than this
 * are shown as one row, in milliseconds. This hides quick flicks to another
 * tab and back.
 */
export const TIMELINE_MERGE_GAP_MS = 120000;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Format a length of time for people.
 * @param {number} ms - milliseconds
 * @returns {string} for example "2h 05m", "7m 30s" or "42s"
 */
export function formatDuration(ms) {
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  return `${seconds}s`;
}

/**
 * Convert milliseconds to decimal hours, the form most timesheets want.
 * @param {number} ms - milliseconds
 * @returns {string} hours with two decimals, for example "1.25"
 */
export function formatHours(ms) {
  return (ms / 3600000).toFixed(2);
}

/**
 * Format a moment as a local 24-hour clock time.
 * @param {number} ms - time in milliseconds since 1970
 * @returns {string} "HH:MM", for example "09:05"
 */
export function formatClock(ms) {
  const date = new Date(ms);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Get the site name of an address.
 * @param {string} url - a page address
 * @returns {string} the host ("mail.example.com") for web pages; for every
 *   other kind of address the scheme ("chrome", "file", "chrome-extension"),
 *   because their hosts are empty or unreadable ids; "unknown" if it cannot be read
 */
export function siteOf(url) {
  try {
    const parsed = new URL(url);
    const isWeb = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    return isWeb && parsed.host ? parsed.host : parsed.protocol.replace(':', '');
  } catch (error) {
    return 'unknown';
  }
}

/**
 * Reduce an address to the amount of detail the user chose for exports.
 * @param {string} url - the full address as recorded
 * @param {string} detail - "full", "path" (drop ?query and #fragment) or "site"
 * @returns {string} the address to show
 */
export function exportUrl(url, detail) {
  if (detail === 'full') return url;
  if (detail === 'site') return siteOf(url);
  try {
    const parsed = new URL(url);
    if (!parsed.host) return `${parsed.protocol}${parsed.pathname}`;
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch (error) {
    return url;
  }
}

/**
 * Summarize one day record.
 * @param {object} record - day record (see store.js)
 * @param {{urlDetail: string, minSeconds: number}} options - export settings
 * @returns {{totalMs: number, pages: object[], timeline: object[]}}
 *   pages: one row per page (same shown address and title), most time first:
 *     { title, site, url, ms, visits, details }
 *   timeline: rows in time order, without rows shorter than minSeconds:
 *     { start, end, ms, title, site, url }
 *   totalMs: all active time that day, including the short rows left out
 *     of the timeline.
 */
export function summarizeDay(record, options) {
  const minMs = Math.max(0, Number(options.minSeconds) || 0) * 1000;
  const pagesByKey = new Map();
  const timeline = [];
  let totalMs = 0;

  for (const segment of record.segments || []) {
    const ms = segment.e - segment.s;
    const url = exportUrl(segment.url, options.urlDetail);
    // While a page is still loading, Chrome uses its address (without the
    // "https://") as the title. Showing that would leak the ?query part
    // that the address setting is meant to hide, so show the trimmed
    // address instead.
    const addressWithoutScheme = segment.url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
    const titleIsAddress = !segment.title
      || segment.title === segment.url
      || segment.title === addressWithoutScheme;
    const title = titleIsAddress ? url : segment.title;
    totalMs += ms;

    // The key decides what counts as "the same page" in the export.
    const key = `${url}\n${title}`;
    let page = pagesByKey.get(key);
    if (!page) {
      page = { title, site: siteOf(segment.url), url, ms: 0, visits: 0, details: '' };
      pagesByKey.set(key, page);
    }
    page.ms += ms;
    page.visits += 1;
    if (!page.details && record.details && record.details[segment.url]) {
      page.details = record.details[segment.url];
    }

    if (ms < minMs) continue;
    const lastRow = timeline[timeline.length - 1];
    const samePageSoonAfter = lastRow
      && lastRow.url === url
      && lastRow.title === title
      && segment.s - lastRow.end <= TIMELINE_MERGE_GAP_MS;
    if (samePageSoonAfter) {
      lastRow.end = segment.e;
      lastRow.ms += ms; // only the active time, not the gap in between
    } else {
      timeline.push({ start: segment.s, end: segment.e, ms, title, site: page.site, url });
    }
  }

  const pages = [...pagesByKey.values()].sort((a, b) => b.ms - a.ms);
  return { totalMs, pages, timeline };
}

/**
 * Make text safe inside one Markdown table cell.
 * @param {string} text - any text (page titles come from web pages, so anything goes)
 * @returns {string} the text on one line with "|" escaped
 */
export function markdownCell(text) {
  return String(text ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
}

/**
 * Make one CSV field.
 * @param {string|number} value - the field's value
 * @returns {string} the value quoted where CSV needs it
 */
export function csvField(value) {
  let text = String(value ?? '');
  // A spreadsheet treats a cell starting with = + - or @ as a formula. Page
  // titles are written by web sites, so a leading apostrophe forces plain text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * Name the weekday of a day key.
 * @param {string} key - "YYYY-MM-DD"
 * @returns {string} for example "Monday"
 */
export function weekdayOf(key) {
  return WEEKDAYS[parseDayKey(key).getDay()];
}

/**
 * Build the Markdown export.
 * @param {object} input
 * @param {{key: string, record: object}[]} input.days - the days to export, in order
 * @param {string} input.from - first day key of the range
 * @param {string} input.to - last day key of the range
 * @param {object} input.settings - current settings (see store.js)
 * @param {string} input.generatedAt - text saying when the export was made
 * @returns {string} the Markdown document
 */
export function buildMarkdown({ days, from, to, settings, generatedAt }) {
  const summaries = days.map((day) => ({ key: day.key, ...summarizeDay(day.record, settings) }));
  const grandTotal = summaries.reduce((sum, day) => sum + day.totalMs, 0);
  const lines = [];

  lines.push(`# Browser time log: ${from === to ? from : `${from} to ${to}`}`, '');
  lines.push(
    `Generated ${generatedAt} by the Browser Time Log extension. Times are local, 24-hour clock. `
    + '"Active time" counts only while a browser window was the focused window and I was not idle; '
    + 'only the tab in front counts, whatever the number of windows.',
    '',
  );

  const instructions = String(settings.codingInstructions || '').trim();
  if (settings.includeInstructions && instructions) {
    lines.push('## How to code this time', '', instructions, '');
  }

  lines.push('## Totals', '', '| Date | Day | Active time | Hours |', '| --- | --- | --- | --- |');
  for (const day of summaries) {
    lines.push(`| ${day.key} | ${weekdayOf(day.key)} | ${formatDuration(day.totalMs)} | ${formatHours(day.totalMs)} |`);
  }
  lines.push(`| **Total** | | **${formatDuration(grandTotal)}** | **${formatHours(grandTotal)}** |`, '');

  for (const day of summaries) {
    if (day.totalMs === 0) continue;
    lines.push(`## ${day.key} (${weekdayOf(day.key)}): ${formatDuration(day.totalMs)}`, '');

    lines.push('### Pages, most time first', '');
    lines.push('| Active time | Site | Page title | Visits | Details | Address |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const page of day.pages) {
      lines.push(
        `| ${formatDuration(page.ms)} | ${markdownCell(page.site)} | ${markdownCell(page.title)} `
        + `| ${page.visits} | ${markdownCell(page.details)} | ${markdownCell(page.url)} |`,
      );
    }
    lines.push('');

    if (settings.includeTimeline && day.timeline.length > 0) {
      lines.push(`### Timeline (stretches under ${Number(settings.minSeconds) || 0}s left out)`, '');
      lines.push('| Start | End | Active time | Site | Page title |', '| --- | --- | --- | --- | --- |');
      for (const row of day.timeline) {
        lines.push(
          `| ${formatClock(row.start)} | ${formatClock(row.end)} | ${formatDuration(row.ms)} `
          + `| ${markdownCell(row.site)} | ${markdownCell(row.title)} |`,
        );
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Build the CSV export: one row per timeline stretch, for spreadsheets.
 * @param {object} input
 * @param {{key: string, record: object}[]} input.days - the days to export, in order
 * @param {object} input.settings - current settings (see store.js)
 * @returns {string} CSV text with a header row
 */
export function buildCsv({ days, settings }) {
  const rows = [['date', 'weekday', 'start', 'end', 'active_seconds', 'active_hours', 'site', 'title', 'address', 'details']];
  for (const day of days) {
    const summary = summarizeDay(day.record, settings);
    const detailsByPage = new Map(summary.pages.map((page) => [`${page.url}\n${page.title}`, page.details]));
    for (const row of summary.timeline) {
      rows.push([
        day.key,
        weekdayOf(day.key),
        formatClock(row.start),
        formatClock(row.end),
        Math.round(row.ms / 1000),
        formatHours(row.ms),
        row.site,
        row.title,
        row.url,
        detailsByPage.get(`${row.url}\n${row.title}`) || '',
      ]);
    }
  }
  return `${rows.map((row) => row.map(csvField).join(',')).join('\r\n')}\r\n`;
}

/**
 * Build the JSON export: the same summaries as the Markdown, as data.
 * @param {object} input
 * @param {{key: string, record: object}[]} input.days - the days to export, in order
 * @param {string} input.from - first day key of the range
 * @param {string} input.to - last day key of the range
 * @param {object} input.settings - current settings (see store.js)
 * @param {string} input.generatedAt - text saying when the export was made
 * @returns {string} indented JSON text
 */
export function buildJson({ days, from, to, settings, generatedAt }) {
  const summaries = days.map((day) => {
    const summary = summarizeDay(day.record, settings);
    return {
      date: day.key,
      weekday: weekdayOf(day.key),
      activeSeconds: Math.round(summary.totalMs / 1000),
      pages: summary.pages.map((page) => ({
        activeSeconds: Math.round(page.ms / 1000),
        site: page.site,
        title: page.title,
        address: page.url,
        visits: page.visits,
        details: page.details,
      })),
      timeline: summary.timeline.map((row) => ({
        start: formatClock(row.start),
        end: formatClock(row.end),
        activeSeconds: Math.round(row.ms / 1000),
        site: row.site,
        title: row.title,
        address: row.url,
      })),
    };
  });
  return JSON.stringify({
    from,
    to,
    generatedAt,
    totalActiveSeconds: summaries.reduce((sum, day) => sum + day.activeSeconds, 0),
    days: summaries,
  }, null, 2);
}
