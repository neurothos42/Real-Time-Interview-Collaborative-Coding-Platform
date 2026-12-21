'use strict';

/**
 * Port of InterviewService.normalizeJavaExecutionSource() and its helpers.
 *
 * For execution only: if the source has several top-level types and helper classes precede the
 * entry-point class (the one with main(), or the single public class), reorder so the entry
 * point comes first. Imports, comments and bodies are preserved.
 */
const { jre } = require('../codegen/regex');
const { javaTrim } = require('../utils/javaCompat');

const TYPE_DECL_PATTERN = jre('\\b(class|interface|enum|record)\\s+([A-Za-z_$][A-Za-z0-9_$]*)', 'g');
const PUBLIC_MODIFIER_PATTERN = /\bpublic\b/;
const MAIN_METHOD_PATTERN = jre(
  '\\b(?:public\\s+static|static\\s+public)\\s+void\\s+main\\s*\\(\\s*(?:final\\s+)?(?:@\\w+\\s+)?' +
    '(?:java\\s*\\.\\s*lang\\s*\\.\\s*)?String\\s*(?:\\[\\s*\\]\\s*(?:@\\w+\\s+)?\\w+|\\.\\.\\.\\s*(?:@\\w+\\s+)?\\w+|\\w+\\s*\\[\\s*\\])\\s*\\)'
);
const PKG_OR_IMPORT = jre('\\b(package|import)\\b[^;]+;', 'g');

const isNl = (c) => c === '\n' || c === '\r';

function maskCommentsAndLiterals(source) {
  if (source === null || source === undefined) return '';
  const len = source.length;
  const cleaned = new Array(len);
  let i = 0;
  while (i < len) {
    const c = source[i];
    if (c === '/' && i + 1 < len && source[i + 1] === '/') {
      cleaned[i++] = ' ';
      cleaned[i++] = ' ';
      while (i < len && !isNl(source[i])) cleaned[i++] = ' ';
    } else if (c === '/' && i + 1 < len && source[i + 1] === '*') {
      cleaned[i++] = ' ';
      cleaned[i++] = ' ';
      while (i < len) {
        if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
          cleaned[i++] = ' ';
          cleaned[i++] = ' ';
          break;
        }
        const b = source[i];
        cleaned[i++] = isNl(b) ? b : ' ';
      }
    } else if (c === '"' && i + 2 < len && source[i + 1] === '"' && source[i + 2] === '"') {
      cleaned[i++] = ' ';
      cleaned[i++] = ' ';
      cleaned[i++] = ' ';
      while (i < len) {
        if (source[i] === '\\' && i + 1 < len) {
          cleaned[i++] = ' ';
          const esc = source[i];
          cleaned[i++] = isNl(esc) ? esc : ' ';
          continue;
        }
        if (source[i] === '"' && i + 2 < len && source[i + 1] === '"' && source[i + 2] === '"') {
          cleaned[i++] = ' ';
          cleaned[i++] = ' ';
          cleaned[i++] = ' ';
          break;
        }
        const tb = source[i];
        cleaned[i++] = isNl(tb) ? tb : ' ';
      }
    } else if (c === '"' || c === "'") {
      cleaned[i++] = ' ';
      while (i < len) {
        const s = source[i];
        if (s === '\\' && i + 1 < len) {
          cleaned[i++] = ' ';
          const esc = source[i];
          cleaned[i++] = isNl(esc) ? esc : ' ';
          continue;
        }
        if (s === c) {
          cleaned[i++] = ' ';
          break;
        }
        if (isNl(s)) {
          cleaned[i++] = s;
          break;
        }
        cleaned[i++] = ' ';
      }
    } else {
      cleaned[i] = c;
      i++;
    }
  }
  return cleaned.join('');
}

function findTopLevelTypeBlocks(source, cleaned) {
  const blocks = [];
  const len = cleaned.length;
  let braceDepth = 0;
  let currentBlockStart = 0;
  let currentBlockOpenBrace = -1;

  for (let i = 0; i < len; i++) {
    const c = cleaned[i];
    if (c === '{') {
      if (braceDepth === 0) currentBlockOpenBrace = i;
      braceDepth++;
    } else if (c === '}') {
      braceDepth--;
      if (braceDepth === 0 && currentBlockOpenBrace !== -1) {
        const closeBraceIndex = i;
        const endIndex = i + 1 < len && source[i + 1] === ';' ? i + 2 : i + 1;
        const header = cleaned.substring(currentBlockStart, currentBlockOpenBrace);

        let lastKeyword = null;
        let lastName = null;
        const re = new RegExp(TYPE_DECL_PATTERN.source, 'g');
        let m;
        while ((m = re.exec(header)) !== null) {
          lastKeyword = m[1];
          lastName = m[2];
        }
        if (lastKeyword !== null && lastName !== null) {
          const body = cleaned.substring(currentBlockOpenBrace, closeBraceIndex + 1);
          blocks.push({
            startIndex: currentBlockStart,
            openBraceIndex: currentBlockOpenBrace,
            closeBraceIndex,
            endIndex,
            keyword: lastKeyword,
            name: lastName,
            isPublic: PUBLIC_MODIFIER_PATTERN.test(header),
            hasMain: MAIN_METHOD_PATTERN.test(body),
          });
          currentBlockStart = endIndex;
        }
        currentBlockOpenBrace = -1;
      }
    }
  }
  if (braceDepth !== 0) return [];
  return blocks;
}

function determineEntryPointIndex(blocks) {
  const mainIndices = [];
  blocks.forEach((b, i) => b.hasMain && mainIndices.push(i));
  if (mainIndices.length === 1) return mainIndices[0];
  if (mainIndices.length > 1) {
    for (const idx of mainIndices) if (blocks[idx].isPublic) return idx;
    return mainIndices[0];
  }
  const publicIndices = [];
  blocks.forEach((b, i) => b.isPublic && publicIndices.push(i));
  if (publicIndices.length === 1) return publicIndices[0];
  return -1;
}

function normalizeJavaExecutionSource(source) {
  if (source === null || source === undefined || javaTrim(source) === '') return source;
  try {
    const cleaned = maskCommentsAndLiterals(source);
    const blocks = findTopLevelTypeBlocks(source, cleaned);
    if (blocks.length <= 1) return source;

    const entryIndex = determineEntryPointIndex(blocks);
    if (entryIndex <= 0) return source;

    let lastPkgOrImportEnd = 0;
    const re = new RegExp(PKG_OR_IMPORT.source, 'g');
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      if (m.index < blocks[0].openBraceIndex) {
        let end = m.index + m[0].length;
        while (end < source.length && source[end] !== '\n' && source[end] !== '\r') end++;
        if (end < source.length && source[end] === '\r') end++;
        if (end < source.length && source[end] === '\n') end++;
        lastPkgOrImportEnd = Math.max(lastPkgOrImportEnd, end);
      }
    }
    if (lastPkgOrImportEnd >= blocks[0].openBraceIndex) return source;

    const preamble = source.substring(0, lastPkgOrImportEnd);
    blocks[0].startIndex = lastPkgOrImportEnd;

    let sb = '';
    const trimmedPreamble = javaTrim(preamble);
    if (trimmedPreamble !== '') sb += trimmedPreamble + '\n\n';
    sb += javaTrim(source.substring(blocks[entryIndex].startIndex, blocks[entryIndex].endIndex));
    for (let i = 0; i < blocks.length; i++) {
      if (i !== entryIndex) {
        sb += '\n\n';
        sb += javaTrim(source.substring(blocks[i].startIndex, blocks[i].endIndex));
      }
    }
    const lastClassEnd = blocks[blocks.length - 1].endIndex;
    if (lastClassEnd < source.length) {
      const trailing = javaTrim(source.substring(lastClassEnd));
      if (trailing !== '') sb += '\n\n' + trailing;
    }
    sb += '\n';
    return sb;
  } catch {
    return source;
  }
}

module.exports = { normalizeJavaExecutionSource };
