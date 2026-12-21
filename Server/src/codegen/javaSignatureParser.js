'use strict';

/** Port of importer.parser.JavaSignatureParser */
const { jre, rep, find } = require('./regex');
const { javaTrim } = require('../utils/javaCompat');

const CLASS_PATTERN = jre('class\\s+(\\w+)');
const METHOD_PATTERN = jre('public\\s+([a-zA-Z0-9_\\[\\]<>,\\s]+?)\\s+([a-zA-Z0-9_]+)\\s*\\(([^)]*)\\)');

// (?s)/\*.*?\*/  then  //.*   (Java's '.' stops at line terminators)
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
const LINE_COMMENT = /\/\/[^\n\r\u0085\u2028\u2029]*/g;

function stripComments(code) {
  if (code === null || code === undefined) return '';
  return code.replace(BLOCK_COMMENT, ' ').replace(LINE_COMMENT, ' ');
}

const stripWs = (s) => s.replace(jre('\\s+', 'g'), '');

function splitParameters(parameters) {
  const result = [];
  let current = '';
  let genericDepth = 0;
  let bracketDepth = 0;
  for (const c of parameters) {
    if (c === '<') genericDepth++;
    else if (c === '>') genericDepth--;
    else if (c === '[') bracketDepth++;
    else if (c === ']') bracketDepth--;
    else if (c === ',' && genericDepth === 0 && bracketDepth === 0) {
      const token = javaTrim(current);
      if (token !== '') result.push(token);
      current = '';
      continue;
    }
    current += c;
  }
  const token = javaTrim(current);
  if (token !== '') result.push(token);
  return result;
}

/** @returns {{className?:string, methodName?:string, returnType?:string, parameterTypes?:string[], parameterNames?:string[]}} */
function parse(javaCode) {
  const metadata = {};
  const cleanCode = stripComments(javaCode);

  const cm = find(CLASS_PATTERN, cleanCode);
  if (cm) metadata.className = cm[1];

  const mm = find(METHOD_PATTERN, cleanCode);
  if (mm) {
    metadata.returnType = stripWs(javaTrim(mm[1]));
    metadata.methodName = javaTrim(mm[2]);

    const parameters = javaTrim(mm[3]);
    const parameterTypes = [];
    const parameterNames = [];
    if (parameters !== '') {
      for (let parameter of splitParameters(parameters)) {
        parameter = javaTrim(parameter);
        const lastSpace = parameter.lastIndexOf(' ');
        if (lastSpace !== -1) {
          parameterTypes.push(stripWs(javaTrim(parameter.substring(0, lastSpace))));
          parameterNames.push(javaTrim(parameter.substring(lastSpace + 1)));
        }
      }
    }
    metadata.parameterTypes = parameterTypes;
    metadata.parameterNames = parameterNames;
  }
  return metadata;
}

module.exports = { parse, stripComments, splitParameters, rep };
