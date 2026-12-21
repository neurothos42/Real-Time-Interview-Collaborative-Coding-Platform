'use strict';

/** Port of candidate.codegen.PythonDriverGenerator */
const { jre, find } = require('./regex');
const { isBlank, javaTrim, javaSplit } = require('../utils/javaCompat');
const { python: T } = require('./templates');

const METHOD_NAME_PATTERN = jre('def\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\(\\s*self\\b');
const RETURN_TYPE_PATTERN = jre('def\\s+[a-zA-Z_][a-zA-Z0-9_]*\\s*\\([^)]*\\)\\s*->\\s*([a-zA-Z0-9_\\[\\],\\s]+):');
const PARAMS_PATTERN = jre('def\\s+[a-zA-Z_][a-zA-Z0-9_]*\\s*\\(\\s*self\\s*(?:,\\s*([^)]*))?\\)');

const DOCSTRINGS = /('''[\s\S]*?'''|"""[\s\S]*?""")/g;
const HASH_COMMENT = /#[^\n\r\u0085\u2028\u2029]*/g;

function stripComments(code) {
  if (code === null || code === undefined) return '';
  return code.replace(DOCSTRINGS, ' ').replace(HASH_COMMENT, ' ');
}

function definesClass(userCode, className) {
  if (userCode === null || userCode === undefined) return false;
  const clean = stripComments(userCode);
  return jre('\\bclass\\s+' + className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(clean);
}

function generateDataStructureDeclarations(userCode) {
  let sb = '';
  if (!definesClass(userCode, 'ListNode')) {
    sb += '# Definition for singly-linked list (injected)\n';
    sb += 'class ListNode:\n';
    sb += '    def __init__(self, val=0, next=None):\n';
    sb += '        self.val = val\n';
    sb += '        self.next = next\n\n';
  }
  return sb;
}

const isListNodeType = (type) => {
  if (type === null || type === undefined) return false;
  const t = javaTrim(type);
  return t === 'ListNode' || t === 'ListNode*' || t === 'Optional[ListNode]';
};

function convertArgument(type, value) {
  if (value === null || value === undefined || javaTrim(value) === '') return 'None';
  value = javaTrim(value);
  const lower = value.toLowerCase();

  if (type === null || type === undefined) {
    if (lower === 'true') return 'True';
    if (lower === 'false') return 'False';
    if (lower === 'null') return 'None';
    return value;
  }
  const t = javaTrim(type);

  if (t === 'ListNode' || t === 'ListNode*' || t === '*ListNode' || t === 'Optional[ListNode]') {
    if (value === '[]' || lower === 'null' || lower === 'none') return 'None';
    return '_build_list_node(' + value + ')';
  }
  if (
    t === 'ListNode[]' || t === 'vector<ListNode*>' || t === 'List[ListNode]' ||
    t === 'List[Optional[ListNode]]' || t === 'List<ListNode>'
  ) {
    if (value === '[]' || lower === 'null' || lower === 'none') return '[]';
    if (value.startsWith('[[')) return '_build_list_node_vector(' + value + ')';
    if (value.startsWith('[')) return '_build_list_node_vector(' + value + ')';
  }

  const tl = t.toLowerCase();
  if (tl === 'boolean' || tl === 'bool') {
    if (lower === 'true') return 'True';
    if (lower === 'false') return 'False';
    return 'bool(' + value + ')';
  }
  if (tl === 'string' || tl === 'str') {
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      return value;
    }
    return '"' + value.split('"').join('\\"') + '"';
  }
  if (tl === 'char') {
    if (value.startsWith("'") && value.endsWith("'")) return value;
    return "'" + value.split("'").join("\\'") + "'";
  }
  if (lower === 'true') return 'True';
  if (lower === 'false') return 'False';
  if (lower === 'null') return 'None';
  return value;
}

function extractMethodName(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const m = find(METHOD_NAME_PATTERN, stripComments(userCode));
  return m ? javaTrim(m[1]) : null;
}

function extractReturnType(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const m = find(RETURN_TYPE_PATTERN, stripComments(userCode));
  return m ? javaTrim(m[1]) : null;
}

function extractParameterTypes(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const m = find(PARAMS_PATTERN, stripComments(userCode));
  if (!m) return null;
  const paramsStr = m[1];
  if (paramsStr === undefined || javaTrim(paramsStr) === '') return [];
  const result = [];
  for (let part of javaSplit(paramsStr, /,/)) {
    part = javaTrim(part);
    if (part.includes(':')) {
      let typePart = javaTrim(part.substring(part.indexOf(':') + 1));
      if (typePart.includes('=')) typePart = javaTrim(typePart.substring(0, typePart.indexOf('=')));
      result.push(typePart);
    } else {
      result.push(part);
    }
  }
  return result;
}

function generate(userCode, metadata, testCases) {
  let source = '';
  source += 'from typing import *\n';
  source += 'import collections\n';
  source += 'import heapq\n';
  source += 'import math\n';
  source += 'import json\n';
  source += 'import base64\n';
  source += 'import sys\n\n';

  source += generateDataStructureDeclarations(userCode);
  source += T.helpers;

  const safeUserCode = userCode !== null && userCode !== undefined ? userCode : '';
  const b64Code = Buffer.from(safeUserCode, 'utf8').toString('base64');
  source += '_user_code_b64 = "' + b64Code + '"\n';
  source += "_user_code = base64.b64decode(_user_code_b64).decode('utf-8')\n\n";
  source += T.safeExec;

  const hasMeta = (k) => metadata && metadata[k] !== undefined && metadata[k] !== null && !isBlank(metadata[k]);
  const methodName = hasMeta('methodName') ? metadata.methodName : extractMethodName(safeUserCode);
  const returnType = hasMeta('returnType') ? metadata.returnType : extractReturnType(safeUserCode);
  const rt = returnType === null || returnType === undefined ? null : returnType.toLowerCase();
  const isVoid = rt === 'void' || rt === 'none';
  const isListNodeReturn = isListNodeType(returnType);
  const paramTypes =
    metadata && Array.isArray(metadata.parameterTypes) && metadata.parameterTypes.length > 0
      ? metadata.parameterTypes
      : extractParameterTypes(safeUserCode);

  source += 'solution = Solution()\n\n';

  if (testCases && testCases.length > 0 && methodName !== null && methodName !== undefined && !isBlank(methodName)) {
    for (const testCase of testCases) {
      const args = testCase.arguments;
      let callArgs = '';
      if (args && args.length > 0) {
        for (let i = 0; i < args.length; i++) {
          const paramType = paramTypes && i < paramTypes.length ? paramTypes[i] : null;
          const converted = convertArgument(paramType, args[i]);
          const varName = 'arg' + i;
          source += varName + ' = ' + converted + '\n';
          if (i > 0) callArgs += ', ';
          callArgs += varName;
        }
        if (isVoid) {
          source += 'solution.' + methodName + '(' + callArgs + ')\n';
          source += 'print(_serialize(arg0))\n';
        } else {
          source += 'res = solution.' + methodName + '(' + callArgs + ')\n';
          source += 'print(_serialize(res, is_list_node=' + (isListNodeReturn ? 'True' : 'False') + '))\n';
        }
      } else if (isVoid) {
        source += 'solution.' + methodName + '()\n';
        source += 'print("[]")\n';
      } else {
        source += 'res = solution.' + methodName + '()\n';
        source += 'print(_serialize(res, is_list_node=' + (isListNodeReturn ? 'True' : 'False') + '))\n';
      }
    }
  }
  return source;
}

module.exports = { generate, convertArgument, stripComments };
