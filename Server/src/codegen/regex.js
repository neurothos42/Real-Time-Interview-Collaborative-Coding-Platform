'use strict';

/**
 * Builds a RegExp from a Java-style pattern source, mapping `\s` to Java's definition
 * ([ \t\n\x0B\f\r], ASCII only) instead of JavaScript's Unicode-aware one.
 */
const JS = ' \\t\\n\\u000B\\f\\r';
function jre(source, flags = '') {
  let out = '';
  let inClass = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') {
      const n = source[i + 1];
      if (n === 's') out += inClass ? JS : `[${JS}]`;
      else out += c + n;
      i++;
      continue;
    }
    if (c === '[' && !inClass) inClass = true;
    else if (c === ']' && inClass) inClass = false;
    out += c;
  }
  return new RegExp(out, flags);
}

/** String.replace(CharSequence, CharSequence): literal, replace-all. */
const rep = (s, a, b) => s.split(a).join(b);

/** Matcher.find() style helper: first match or null. */
const find = (re, s) => {
  const r = new RegExp(re.source, re.flags.replace('g', ''));
  return r.exec(s);
};

module.exports = { jre, rep, find };
