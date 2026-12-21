'use strict';

/**
 * Date serialisation that matches what Jackson produced in the Spring backend.
 *
 *  - LocalDateTime  -> "2026-12-12T15:20:16.255"  (zone-less, process-local time,
 *                      fraction printed with trailing zeros trimmed, omitted if zero)
 *  - Instant        -> "2026-12-12T15:20:16.255Z" (fraction trimmed likewise)
 *
 * Mongo stores both as BSON Dates. Spring converted LocalDateTime <-> Date using the
 * JVM default zone; the Node process timezone (TZ) plays that role here.
 */

const pad = (n, w = 2) => String(n).padStart(w, '0');

function fraction(ms) {
  if (!ms) return '';
  return '.' + pad(ms, 3).replace(/0+$/, '');
}

function toDate(value) {
  if (value === null || value === undefined) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Jackson LocalDateTime */
function localDateTimeString(value) {
  const d = toDate(value);
  if (!d) return null;
  return (
    `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${fraction(d.getMilliseconds())}`
  );
}

/** Jackson Instant */
function instantString(value) {
  const d = toDate(value);
  if (!d) return null;
  return (
    `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
    `${fraction(d.getUTCMilliseconds())}Z`
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** DateTimeFormatter.ofPattern("MMM dd, yyyy") in the default zone (en-US) */
function formatMonthDayYear(value) {
  const d = toDate(value);
  if (!d) return null;
  return `${MONTHS[d.getMonth()]} ${pad(d.getDate())}, ${pad(d.getFullYear(), 4)}`;
}

/** DateTimeFormatter.ofPattern("MMM dd, yyyy 'at' hh:mm a") in the default zone (en-US) */
function formatMonthDayYearAtTime(value) {
  const d = toDate(value);
  if (!d) return null;
  const h24 = d.getHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${formatMonthDayYear(d)} at ${pad(h12)}:${pad(d.getMinutes())} ${h24 < 12 ? 'AM' : 'PM'}`;
}

module.exports = {
  localDateTimeString,
  instantString,
  formatMonthDayYear,
  formatMonthDayYearAtTime,
};
