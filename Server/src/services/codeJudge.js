'use strict';

/**
 * Shared helpers of RunCodeService / SubmitCodeService: error classification of the compiler
 * response and the output comparison used by the judge.
 */
const { javaTrim, javaSplit, javaParseDouble, JAVA_LINEBREAK, JAVA_WS_RUN } = require('../utils/javaCompat');

const COMPILERS = { java: 'openjdk-25', python: 'python-3.14', python3: 'python-3.14', cpp: 'g++-15', 'c++': 'g++-15' };

function getCompiler(language) {
  const c = COMPILERS[String(language).toLowerCase()];
  if (!c) throw new (require('../utils/errors').ApiError)(`Unsupported language: ${language}`, 400);
  return c;
}

/** The generated Python driver prints these prefixes when user code fails to compile. */
function isCaughtSyntaxError(rawOutput) {
  return (
    rawOutput.startsWith('SyntaxError:') ||
    rawOutput.startsWith('CompilationError:') ||
    rawOutput.startsWith('IndentationError:')
  );
}

function isSuccess(res) {
  return !!res && (String(res.status || '').toLowerCase() === 'success' || (res.exitCode !== null && res.exitCode === 0));
}

/** Distinguishes "Compilation Error" from "Runtime Error" for a non-successful execution. */
function classifyFailure(res) {
  const errorMsg = res && res.error !== null && res.error !== undefined ? res.error : '';
  const exitCode = res ? res.exitCode : null;
  const isRuntimeError =
    errorMsg.includes('Exception in thread') ||
    errorMsg.includes('java.lang.') ||
    errorMsg.includes('at Main.') ||
    errorMsg.includes('Internal error:') ||
    (exitCode !== null && exitCode > 128);
  const isCompilationError =
    !isRuntimeError &&
    (((errorMsg.includes(': error:') || errorMsg.startsWith('error:') || errorMsg.includes('error: ') || errorMsg.includes('[ERROR]')) &&
      !errorMsg.includes('Internal error:')) ||
      (exitCode !== null && exitCode === 1 && !errorMsg.includes('Exception')));
  return { status: isCompilationError ? 'Compilation Error' : 'Runtime Error', errorMsg, exitCode };
}

function extractTopLevelItems(input) {
  const items = [];
  if (input === null || input === undefined || input.length <= 2) return items;
  const inner = javaTrim(input.substring(1, input.length - 1));
  if (inner === '') return items;
  let depth = 0;
  let current = '';
  for (const c of inner) {
    if (c === '[' || c === '{' || c === '(') {
      depth++;
      current += c;
    } else if (c === ']' || c === '}' || c === ')') {
      depth--;
      current += c;
    } else if (c === ',' && depth === 0) {
      const item = javaTrim(current);
      if (item !== '') items.push(item);
      current = '';
    } else {
      current += c;
    }
  }
  const item = javaTrim(current);
  if (item !== '') items.push(item);
  return items;
}

function compareUnordered(expected, actual) {
  if (!expected.startsWith('[') || !expected.endsWith(']') || !actual.startsWith('[') || !actual.endsWith(']')) {
    return false;
  }
  const a = extractTopLevelItems(expected);
  const b = extractTopLevelItems(actual);
  if (a.length !== b.length) return false;
  a.sort();
  b.sort();
  return a.every((v, i) => v === b[i]);
}

function compareOutputs(expected, actual, question) {
  if (expected === actual) return true;
  if (expected.toLowerCase() === actual.toLowerCase()) return true;

  const en = javaParseDouble(expected);
  const an = javaParseDouble(actual);
  if (en !== undefined && an !== undefined) return Math.abs(en - an) < 1e-9;

  const slug = question && question.slug;
  const allowsAnyOrder =
    !!question &&
    ((question.description && question.description.toLowerCase().includes('any order')) ||
      (slug &&
        (slug.includes('n-queens') ||
          slug.includes('subsets') ||
          slug.includes('permutations') ||
          slug.includes('combination-sum'))));
  if (allowsAnyOrder) return compareUnordered(expected, actual);
  return false;
}

/** Compares program output (one line per test case) with the expected outputs. */
function judge(output, testCases, question) {
  const actualOutputs = javaSplit(javaTrim(output || ''), JAVA_LINEBREAK);
  let passed = 0;
  for (let i = 0; i < testCases.length && i < actualOutputs.length; i++) {
    const expected = javaTrim(String(testCases[i].expectedOutput).replace(JAVA_WS_RUN, ''));
    const actual = javaTrim(actualOutputs[i].replace(JAVA_WS_RUN, ''));
    if (compareOutputs(expected, actual, question)) passed++;
  }
  return passed;
}

module.exports = {
  getCompiler,
  isCaughtSyntaxError,
  isSuccess,
  classifyFailure,
  compareOutputs,
  compareUnordered,
  extractTopLevelItems,
  judge,
};
