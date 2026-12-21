'use strict';

/** Port of bot.util.GeminiJsonParser */
const { ApiError } = require('../utils/errors');

const bad = (m) => new ApiError(m, 502);

function stripCodeFences(text) {
  let result = text;
  if (result.startsWith('```')) {
    const firstNewline = result.indexOf('\n');
    if (firstNewline !== -1) result = result.substring(firstNewline + 1);
  }
  if (result.endsWith('```')) result = result.substring(0, result.lastIndexOf('```'));
  return result.trim();
}

/** First balanced { ... } or [ ... ] block (does not account for brackets inside strings - same as original). */
function extractJsonObjectOrArray(text) {
  const objStart = text.indexOf('{');
  const arrStart = text.indexOf('[');
  if (objStart === -1 && arrStart === -1) throw bad('No JSON object found in AI response');
  const useObject = objStart !== -1 && (arrStart === -1 || objStart < arrStart);
  const open = useObject ? '{' : '[';
  const close = useObject ? '}' : ']';
  const start = useObject ? objStart : arrStart;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === open) depth++;
    if (c === close) depth--;
    if (depth === 0) return text.substring(start, i + 1);
  }
  throw bad('Unbalanced JSON structure in AI response');
}

function parse(rawText) {
  if (rawText === null || rawText === undefined || rawText.trim() === '') {
    throw bad('Empty response received from AI model');
  }
  const slice = extractJsonObjectOrArray(stripCodeFences(rawText.trim()));
  try {
    return JSON.parse(slice);
  } catch (e) {
    throw bad(`Failed to parse AI response as JSON: ${e.message}`);
  }
}

module.exports = { parse, stripCodeFences, extractJsonObjectOrArray };
