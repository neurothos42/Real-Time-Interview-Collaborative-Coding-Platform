'use strict';

/** Port of candidate.codegen.JavaDriverGenerator */
const { jre, rep } = require('./regex');
const { isBlank, javaTrim, javaSplit } = require('../utils/javaCompat');
const signatureParser = require('./javaSignatureParser');
const { java: T } = require('./templates');

const DOT = '[^\\n\\r\\u0085\\u2028\\u2029]';

function transformUserCode(code) {
  code = code.replace(jre('public\\s+class\\s+Solution'), 'public class Main');
  code = code.replace(jre('class\\s+Solution'), 'public class Main');
  return code;
}

function removeLastBrace(code) {
  const lastBrace = code.lastIndexOf('}');
  if (lastBrace === -1) return code;
  return code.substring(0, lastBrace);
}

function definesClass(code, className) {
  if (code === null || code === undefined) return false;
  const stripped = code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(new RegExp('//' + DOT + '*', 'g'), ' ');
  return jre('\\bclass\\s+' + className + '\\b').test(stripped);
}

function extractBracketedItems(input) {
  const items = [];
  if (input === null || input === undefined || isBlank(input)) return items;
  let depth = 0;
  let current = '';
  for (const c of input) {
    if (c === '[') {
      depth++;
      if (depth > 1) current += c;
    } else if (c === ']') {
      depth--;
      if (depth >= 1) {
        current += c;
        if (depth === 1) {
          items.push(javaTrim(current));
          current = '';
        }
      }
    } else if (depth > 1) {
      current += c;
    }
  }
  return items;
}

const strip = (s) => rep(rep(s, '[', ''), ']', '');
const noQuote = (s) => rep(s, '"', '');
const braces = (s) => rep(rep(s, '[', '{'), ']', '}');

function inferArgument(value) {
  if (value.startsWith('[[')) return 'new int[][]' + braces(value);
  if (value.startsWith('[')) {
    if (value.includes('"')) return convertArgument('String[]', value);
    if (value.toLowerCase() === 'true' || value.toLowerCase() === 'false') {
      return convertArgument('boolean[]', value);
    }
    return convertArgument('int[]', value);
  }
  if (value.toLowerCase() === 'true' || value.toLowerCase() === 'false') return value.toLowerCase();
  return value;
}

function primArray(value, javaType) {
  const nums = javaTrim(strip(value));
  if (nums === '') return `new ${javaType}[]{}`;
  return `new ${javaType}[]{` + nums + '}';
}

function listOf(value, empty, wrapStrings) {
  const body = javaTrim(strip(value));
  if (body === '') return empty;
  if (!wrapStrings) return 'new ArrayList<>(Arrays.asList(' + body + '))';
  const parts = javaSplit(body, /,/);
  let sb = 'new ArrayList<>(Arrays.asList(';
  for (let i = 0; i < parts.length; i++) {
    sb += '"' + noQuote(javaTrim(parts[i])) + '"';
    if (i !== parts.length - 1) sb += ', ';
  }
  return sb + '))';
}

function convertArgument(type, value) {
  if (value === null || value === undefined) return 'null';
  value = javaTrim(value);
  if (type !== null && type !== undefined) type = type.replace(jre('\\s+', 'g'), '');
  if (type === null || type === undefined || isBlank(type)) return inferArgument(value);

  switch (type) {
    case 'int':
    case 'long':
    case 'double':
    case 'float':
      return value;
    case 'boolean':
      return value.toLowerCase();
    case 'String':
      if (value.startsWith('"') && value.endsWith('"')) return value;
      return '"' + noQuote(value) + '"';
    case 'char':
      if (value.startsWith("'") && value.endsWith("'")) return value;
      return "'" + rep(rep(value, "'", ''), '"', '') + "'";
    case 'int[]':
      return primArray(value, 'int');
    case 'long[]':
      return primArray(value, 'long');
    case 'double[]':
      return primArray(value, 'double');
    case 'boolean[]':
      return primArray(value, 'boolean');
    case 'String[]': {
      const text = javaTrim(strip(value));
      if (text === '') return 'new String[]{}';
      const parts = javaSplit(text, /,/);
      let sb = 'new String[]{';
      for (let i = 0; i < parts.length; i++) {
        sb += '"' + noQuote(javaTrim(parts[i])) + '"';
        if (i !== parts.length - 1) sb += ', ';
      }
      return sb + '}';
    }
    case 'int[][]':
      if (value === '[]' || isBlank(value)) return 'new int[][]{}';
      return 'new int[][]' + braces(value);
    case 'char[][]':
      if (value === '[]' || isBlank(value)) return 'new char[][]{}';
      return 'new char[][]' + braces(rep(value, '"', "'"));
    case 'String[][]': {
      if (value === '[]' || isBlank(value)) return 'new String[][]{}';
      const inners = extractBracketedItems(value);
      if (inners.length === 0) return 'new String[][]' + braces(value);
      let sb = 'new String[][]{';
      for (let i = 0; i < inners.length; i++) {
        const row = javaTrim(strip(inners[i]));
        sb += '{';
        if (row !== '') {
          const items = javaSplit(row, /,/);
          for (let j = 0; j < items.length; j++) {
            sb += '"' + noQuote(javaTrim(items[j])) + '"';
            if (j !== items.length - 1) sb += ', ';
          }
        }
        sb += '}';
        if (i !== inners.length - 1) sb += ', ';
      }
      return sb + '}';
    }
    case 'List<Integer>':
    case 'ArrayList<Integer>':
      return listOf(value, 'new ArrayList<Integer>()', false);
    case 'List<Long>':
    case 'ArrayList<Long>':
      return listOf(value, 'new ArrayList<Long>()', false);
    case 'List<Double>':
    case 'ArrayList<Double>':
      return listOf(value, 'new ArrayList<Double>()', false);
    case 'List<String>':
    case 'ArrayList<String>':
      return listOf(value, 'new ArrayList<String>()', true);
    case 'List<List<Integer>>': {
      if (value === '[]' || value === '[[]]' || isBlank(value)) return 'new ArrayList<List<Integer>>()';
      const inners = extractBracketedItems(value);
      let sb = 'new ArrayList<>(Arrays.asList(';
      for (let i = 0; i < inners.length; i++) {
        const nums = javaTrim(strip(inners[i]));
        if (nums === '') sb += 'new ArrayList<Integer>()';
        else sb += 'Arrays.asList(' + nums + ')';
        if (i !== inners.length - 1) sb += ', ';
      }
      return sb + '))';
    }
    case 'List<List<String>>': {
      if (value === '[]' || value === '[[]]' || isBlank(value)) return 'new ArrayList<List<String>>()';
      const inners = extractBracketedItems(value);
      let sb = 'new ArrayList<>(Arrays.asList(';
      for (let i = 0; i < inners.length; i++) {
        const row = javaTrim(strip(inners[i]));
        if (row === '') {
          sb += 'new ArrayList<String>()';
        } else {
          const items = javaSplit(row, /,/);
          sb += 'Arrays.asList(';
          for (let j = 0; j < items.length; j++) {
            sb += '"' + noQuote(javaTrim(items[j])) + '"';
            if (j !== items.length - 1) sb += ', ';
          }
          sb += ')';
        }
        if (i !== inners.length - 1) sb += ', ';
      }
      return sb + '))';
    }
    case 'ListNode': {
      const t = javaTrim(value);
      if (t === '[]' || t === 'null' || t === '') return 'null';
      return 'buildListNode(' + convertArgument('int[]', t) + ')';
    }
    case 'ListNode[]': {
      const t = javaTrim(value);
      if (t === '[]' || t === 'null' || t === '') return 'new ListNode[]{}';
      return 'buildListNodeArray(' + convertArgument('int[][]', t) + ')';
    }
    default:
      return value;
  }
}

function generateInvocation(metadata, testCase) {
  let b = '';
  const returnType = metadata.returnType;
  const isVoid = returnType !== null && returnType !== undefined && returnType.toLowerCase() === 'void';
  const args = testCase.arguments ? testCase.arguments : [];
  const paramTypes = metadata.parameterTypes;

  b += '        {\n';
  b += '            resetStaticState();\n';
  b += '            Main solution = new Main();\n';

  if (isVoid) {
    let callArgs = '';
    for (let i = 0; i < args.length; i++) {
      const paramType = paramTypes && i < paramTypes.length ? paramTypes[i] : null;
      const converted = convertArgument(paramType, args[i]);
      const varType = paramType !== null && paramType !== undefined && !isBlank(paramType) ? paramType : 'Object';
      b += '            ' + varType + ' arg' + i + ' = ' + converted + ';\n';
      if (i > 0) callArgs += ', ';
      callArgs += 'arg' + i;
    }
    b += '            solution.' + metadata.methodName + '(' + callArgs + ');\n';
    if (args.length > 0) {
      const firstParam = paramTypes && paramTypes.length > 0 ? paramTypes[0] : '';
      if (firstParam === 'ListNode') b += '            System.out.println(formatListNode(arg0));\n';
      else b += '            System.out.println(formatResult(arg0));\n';
    }
  } else {
    let callArgs = '';
    for (let i = 0; i < args.length; i++) {
      const paramType = paramTypes && i < paramTypes.length ? paramTypes[i] : null;
      const converted = convertArgument(paramType, args[i]);
      if (i > 0) callArgs += ', ';
      callArgs += converted;
    }
    if (returnType === 'ListNode') {
      b += '            System.out.println(formatListNode(solution.' + metadata.methodName + '(' + callArgs + ')));\n';
    } else {
      b += '            System.out.println(formatResult(solution.' + metadata.methodName + '(' + callArgs + ')));\n';
    }
  }
  b += '        }\n';
  return b;
}

function generateMainMethod(metadata, testCases) {
  let b = '    public static void main(String[] args) {\n\n';
  if (testCases && testCases.length > 0 && metadata && metadata.methodName !== null && metadata.methodName !== undefined) {
    for (const tc of testCases) b += generateInvocation(metadata, tc);
  }
  b += '    }\n';
  return b;
}

function generateDataStructureClasses(userCode) {
  return definesClass(userCode, 'ListNode') ? '' : T.listNodeClass;
}

function generate(userCode, metadata, testCases) {
  if (!metadata || metadata.methodName === null || metadata.methodName === undefined || isBlank(metadata.methodName)) {
    metadata = signatureParser.parse(userCode);
  }
  let transformed = transformUserCode(userCode);
  transformed = removeLastBrace(transformed);

  let source = '';
  source += 'import java.util.*;\n';
  source += 'import java.util.Arrays;\n\n';
  source += transformed;
  source += '\n\n';
  source += T.formatResult;
  source += T.resetStaticState;
  source += T.dataStructureHelpers;
  source += generateMainMethod(metadata, testCases);
  source += '\n}\n\n';
  source += generateDataStructureClasses(userCode);
  return source;
}

module.exports = { generate, convertArgument, definesClass };
