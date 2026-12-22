/**
 * payperiod.js - date helpers and pay period arithmetic.
 *
 * Everything here is a pure function (no browser APIs), so it runs the same
 * in the extension and in the Node tests. Days are written as "day keys":
 * the string "YYYY-MM-DD" in the computer's LOCAL time zone. The export page
 * uses these functions to turn a preset such as "this pay period so far"
 * into a first day and a last day.
 *
 * Project: Browser Time Log (Chrome extension)
 * @author Claude (Anthropic), written for and prompted by William Munnich
 * @date Last edited 2026-12-22
 */

/**
 * Turn a Date into its local day key.
 * @param {Date} date - any moment
 * @returns {string} "YYYY-MM-DD" for the local calendar day of that moment
 */
export function dayKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Turn a day key back into a Date at local midnight.
 * @param {string} key - "YYYY-MM-DD"
 * @returns {Date} local midnight at the start of that day
 * @throws {Error} if the key is not a real calendar date
 */
export function parseDayKey(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key));
  if (!match) throw new Error(`Not a date in YYYY-MM-DD form: ${key}`);
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  // new Date(2026, 1, 31) silently rolls over to March; reject that.
  if (dayKey(date) !== key) throw new Error(`Not a real calendar date: ${key}`);
  return date;
}

/**
 * Move a date by a whole number of calendar days.
 * Uses the calendar (not 24-hour steps) so daylight saving changes do not
 * shift the result.
 * @param {Date} date - starting day
 * @param {number} days - days to add; negative goes back
 * @returns {Date} local midnight of the resulting day
 */
export function addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * Count calendar days from one date to another.
 * @param {Date} from - earlier day
 * @param {Date} to - later day
 * @returns {number} whole days from `from` to `to` (negative if `to` is earlier)
 */
export function daysBetween(from, to) {
  // Date.UTC ignores the local time zone, so a 23- or 25-hour daylight
  // saving day still counts as exactly one day.
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86400000);
}

/**
 * List every day key from `fromKey` to `toKey`, both included.
 * @param {string} fromKey - first day, "YYYY-MM-DD"
 * @param {string} toKey - last day, "YYYY-MM-DD"
 * @returns {string[]} the day keys in order; empty if toKey is before fromKey
 */
export function dayKeysInRange(fromKey, toKey) {
  const first = parseDayKey(fromKey);
  const count = daysBetween(first, parseDayKey(toKey)) + 1;
  const keys = [];
  for (let i = 0; i < count; i += 1) keys.push(dayKey(addDays(first, i)));
  return keys;
}

/**
 * Find the pay period that contains a given day.
 *
 * Supported schedules (settings.payType):
 * - "weekly":      7-day periods; settings.payAnchor is the first day of any one period.
 * - "biweekly":    14-day periods; same anchor idea.
 * - "semimonthly": the 1st to the 15th, and the 16th to the end of the month.
 * - "monthly":     starts on settings.payMonthStartDay (1-28) of each month.
 *
 * @param {Date} date - the day to look up
 * @param {{payType: string, payAnchor: string, payMonthStartDay: number}} settings - pay schedule
 * @returns {{start: Date, end: Date}} first and last day of the period (both included)
 * @throws {Error} if payType is unknown or payAnchor is not a date
 */
export function periodContaining(date, settings) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());

  if (settings.payType === 'weekly' || settings.payType === 'biweekly') {
    const length = settings.payType === 'weekly' ? 7 : 14;
    const anchor = parseDayKey(settings.payAnchor);
    // Math.floor (not truncation) so days before the anchor also land in the right period.
    const periodIndex = Math.floor(daysBetween(anchor, day) / length);
    const start = addDays(anchor, periodIndex * length);
    return { start, end: addDays(start, length - 1) };
  }

  if (settings.payType === 'semimonthly') {
    if (day.getDate() <= 15) {
      return {
        start: new Date(day.getFullYear(), day.getMonth(), 1),
        end: new Date(day.getFullYear(), day.getMonth(), 15),
      };
    }
    return {
      start: new Date(day.getFullYear(), day.getMonth(), 16),
      // Day 0 of next month is the last day of this month.
      end: new Date(day.getFullYear(), day.getMonth() + 1, 0),
    };
  }

  if (settings.payType === 'monthly') {
    // Keep the start day in 1-28 so it exists in every month.
    const startDay = Math.min(28, Math.max(1, Number(settings.payMonthStartDay) || 1));
    const monthOffset = day.getDate() >= startDay ? 0 : -1;
    const start = new Date(day.getFullYear(), day.getMonth() + monthOffset, startDay);
    const nextStart = new Date(start.getFullYear(), start.getMonth() + 1, startDay);
    return { start, end: addDays(nextStart, -1) };
  }

  throw new Error(`Unknown pay schedule: ${settings.payType}`);
}

/**
 * Turn an export preset into a first and last day.
 *
 * Presets:
 * - "today":        today only
 * - "yesterday":    yesterday only
 * - "this-period":  first day of the current pay period up to today
 * - "last-period":  the whole pay period before the current one
 *
 * @param {string} preset - one of the names above
 * @param {Date} today - the current day (passed in so tests can fix it)
 * @param {{payType: string, payAnchor: string, payMonthStartDay: number}} settings - pay schedule
 * @returns {{from: string, to: string}} day keys of the first and last day
 * @throws {Error} if the preset name is unknown
 */
export function presetRange(preset, today, settings) {
  if (preset === 'today') return { from: dayKey(today), to: dayKey(today) };
  if (preset === 'yesterday') {
    const yesterday = dayKey(addDays(today, -1));
    return { from: yesterday, to: yesterday };
  }
  const current = periodContaining(today, settings);
  if (preset === 'this-period') return { from: dayKey(current.start), to: dayKey(today) };
  if (preset === 'last-period') {
    const previous = periodContaining(addDays(current.start, -1), settings);
    return { from: dayKey(previous.start), to: dayKey(previous.end) };
  }
  throw new Error(`Unknown preset: ${preset}`);
}
