'use strict';

/**
 * Small helpers that reproduce the exact semantics of the Java APIs the original
 * backend relied on, so behaviour (and generated judge programs) stay identical.
 */

// Character.isWhitespace(): ASCII whitespace + Unicode space separators except the
// non-breaking ones (U+00A0, U+2007, U+202F).
const JAVA_WS_CLASS =
  '\\t\\n\\u000B\\f\\r\\u001C-\\u0020\\u1680\\u2000-\\u2006\\u2008-\\u200A\\u2028\\u2029\\u205F\\u3000';
const JAVA_WS_START = new RegExp(`^[${JAVA_WS_CLASS}]+`);
const JAVA_WS_END = new RegExp(`[${JAVA_WS_CLASS}]+$`);
const JAVA_WS_ALL = new RegExp(`^[${JAVA_WS_CLASS}]*$`);

/** String.isBlank() */
function isBlank(s) {
  return s === null || s === undefined || JAVA_WS_ALL.test(s);
}

/** String.trim(): strips every leading/trailing char <= U+0020. */
function javaTrim(s) {
  let start = 0;
  let end = s.length;
  while (start < end && s.charCodeAt(start) <= 0x20) start++;
  while (end > start && s.charCodeAt(end - 1) <= 0x20) end--;
  return s.substring(start, end);
}

/** String.strip() equivalent used where Java code relied on Unicode-aware stripping. */
function javaStrip(s) {
  return s.replace(JAVA_WS_START, '').replace(JAVA_WS_END, '');
}

/**
 * String.split(regex) with limit 0:
 *  - if the regex never matches, returns [input]
 *  - trailing empty strings are removed
 *  - a zero-width match at index 0 never produces a leading empty string
 */
function javaSplit(input, regex) {
  const flags = regex.flags.includes('g') ? regex.flags : regex.flags + 'g';
  const re = new RegExp(regex.source, flags);
  const parts = [];
  let last = 0;
  let m;
  let matched = false;
  while ((m = re.exec(input)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex++;
      if (m.index === 0 || m.index >= input.length) continue;
    }
    matched = true;
    if (!(m.index === 0 && m[0].length === 0)) {
      parts.push(input.substring(last, m.index));
    }
    last = m.index + m[0].length;
  }
  if (!matched) return [input];
  parts.push(input.substring(last));
  let n = parts.length;
  while (n > 0 && parts[n - 1] === '') n--;
  return parts.slice(0, n);
}

/** Java's `\R` linebreak matcher. */
const JAVA_LINEBREAK = /\r\n|[\n\u000B\f\r\u0085\u2028\u2029]/;

/** Java's `\s` (ASCII only): [ \t\n\x0B\f\r] */
const JAVA_WS_RUN = /[ \t\n\u000B\f\r]+/g;

/**
 * Double.parseDouble(): returns NaN-or-number, or `undefined` when Java would
 * throw NumberFormatException. Accepts the Java float grammar (incl. trailing
 * d/D/f/F, NaN, Infinity) and trims leading/trailing whitespace like Java does.
 */
function javaParseDouble(str) {
  if (str === null || str === undefined) return undefined;
  const s = javaTrim(String(str));
  if (s === '') return undefined;
  if (/^[+-]?NaN$/.test(s)) return NaN;
  if (/^[+-]?Infinity$/.test(s)) return s.startsWith('-') ? -Infinity : Infinity;
  const dec = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fFdD]?$/;
  if (dec.test(s)) return parseFloat(s.replace(/[fFdD]$/, ''));
  const hex = /^([+-]?)0[xX]([0-9a-fA-F]*\.?[0-9a-fA-F]*)[pP]([+-]?\d+)[fFdD]?$/;
  const hm = hex.exec(s);
  if (hm && hm[2] !== '' && hm[2] !== '.') {
    const [intPart, fracPart = ''] = hm[2].split('.');
    let mant = intPart ? parseInt(intPart, 16) : 0;
    if (fracPart) mant += parseInt(fracPart, 16) / Math.pow(16, fracPart.length);
    return (hm[1] === '-' ? -1 : 1) * mant * Math.pow(2, parseInt(hm[3], 10));
  }
  return undefined;
}

module.exports = {
  isBlank,
  javaTrim,
  javaStrip,
  javaSplit,
  javaParseDouble,
  JAVA_LINEBREAK,
  JAVA_WS_RUN,
};
