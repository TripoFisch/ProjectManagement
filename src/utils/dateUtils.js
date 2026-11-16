/* ═══════════════════════════════════════════════════════════════
   Date Utilities — Project management software
   ═══════════════════════════════════════════════════════════════ */

const MS_PER_DAY = 86400000;

/**
 * Return today's UTC midnight timestamp (ms) using local calendar date.
 */
export function getTodayUTC() {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Convert an Excel serial date number to an ISO date string (YYYY-MM-DD).
 * Excel epoch is Jan 0, 1900 (serial 1 = Jan 1, 1900).
 * Accounts for the Lotus 123 leap-year bug (serial 60 = Feb 29, 1900 which didn't exist).
 */
export function excelSerialToISO(serial) {
  if (serial == null || serial === '' || isNaN(serial)) return null;
  const num = Number(serial);
  if (num <= 0) return null;

  // Excel incorrectly treats 1900 as a leap year; serials > 60 are off by 1 day.
  const adjusted = num > 60 ? num - 1 : num;
  // Excel serial 1 = Jan 1, 1900.  JS Date epoch: Jan 1, 1970.
  // Days between 1900-01-01 and 1970-01-01 = 25567
  const date = new Date((adjusted - 1) * MS_PER_DAY - 25567 * MS_PER_DAY);

  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parse an ISO string (YYYY-MM-DD) to a Date object (UTC midnight).
 * Returns null for empty or invalid date strings.
 */
export function isoToDate(isoStr) {
  if (!isoStr || typeof isoStr !== 'string') return null;
  const parts = isoStr.split('-');
  if (parts.length !== 3) return null;
  const [y, m, d] = parts.map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return isNaN(date.getTime()) ? null : date;
}

/**
 * Format an ISO string to 'MMM DD, YYYY' for display.
 */
export function formatDate(isoStr) {
  if (!isoStr) return '—';
  const date = isoToDate(isoStr);
  if (!date) return '—';

  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return `${months[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/**
 * Returns true if the task is late:
 * targetDateFinish is in the past AND dateFinished is null/empty.
 */
export function isLate(targetDateFinish, dateFinished) {
  if (!targetDateFinish || dateFinished) return false;

  const target = isoToDate(targetDateFinish);
  if (!target) return false;
  return target.getTime() < getTodayUTC();
}

/**
 * Returns true if targetDateFinish is within `days` days from today
 * AND the task is not yet finished.
 */
export function isDueSoon(targetDateFinish, dateFinished, days = 3) {
  if (!targetDateFinish || dateFinished) return false;

  const target = isoToDate(targetDateFinish);
  if (!target) return false;
  const diff = target.getTime() - getTodayUTC();

  return diff >= 0 && diff <= days * MS_PER_DAY;
}

/**
 * Returns true if actualDate is before targetDate (both ISO strings).
 */
export function isBeforeTarget(actualDate, targetDate) {
  if (!actualDate || !targetDate) return false;
  const actual = isoToDate(actualDate);
  const target = isoToDate(targetDate);
  if (!actual || !target) return false;
  return actual.getTime() < target.getTime();
}

/**
 * Return the number of days between two ISO dates (absolute value).
 */
export function daysBetween(dateA, dateB) {
  if (!dateA || !dateB) return 0;
  const a = isoToDate(dateA);
  const b = isoToDate(dateB);
  if (!a || !b) return 0;
  return Math.round(Math.abs(a.getTime() - b.getTime()) / MS_PER_DAY);
}

/**
 * Return today's date as an ISO string (YYYY-MM-DD).
 */
export function today() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Return the number of days a task is overdue (positive = overdue).
 * Returns 0 if not overdue or if dates are missing.
 */
export function daysOverdue(task) {
  if (!task || !task.targetDateFinish || task.dateFinished) return 0;
  const target = isoToDate(task.targetDateFinish);
  if (!target) return 0;
  const diff = getTodayUTC() - target.getTime();
  return diff > 0 ? Math.floor(diff / MS_PER_DAY) : 0;
}

/**
 * Calculate duration in days between dateStarted and dateFinished (or today if not finished).
 * Returns task.duration if actual dates are not available.
 */
export function durationDays(task) {
  if (!task) return null;
  if (task.dateStarted && task.dateFinished) {
    return daysBetween(task.dateStarted, task.dateFinished);
  }
  if (task.dateStarted) {
    return daysBetween(task.dateStarted, today());
  }
  return task.duration ?? null;
}

/**
 * Add days to an ISO date string and return a new ISO date string.
 */
export function addDaysToISO(isoStr, days) {
  if (!isoStr) return '';
  if (!days) return isoStr;
  const date = isoToDate(isoStr);
  if (!date) return isoStr;
  date.setUTCDate(date.getUTCDate() + days);
  const yOut = date.getUTCFullYear();
  const mOut = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dOut = String(date.getUTCDate()).padStart(2, '0');
  return `${yOut}-${mOut}-${dOut}`;
}

