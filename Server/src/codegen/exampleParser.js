'use strict';

/** Port of importer.parser.ExampleParser */
const { isBlank, javaTrim } = require('../utils/javaCompat');

function addArgument(args, token) {
  token = javaTrim(token);
  if (token === '') return;
  const eq = token.indexOf('=');
  if (eq !== -1) token = javaTrim(token.substring(eq + 1));
  args.push(token);
}

function parseArguments(input) {
  const args = [];
  if (input === null || input === undefined || isBlank(input)) return args;
  let current = '';
  let depth = 0;
  for (const c of input) {
    if (c === '[') depth++;
    if (c === ']') depth--;
    if (c === ',' && depth === 0) {
      addArgument(args, current);
      current = '';
      continue;
    }
    current += c;
  }
  addArgument(args, current);
  return args;
}

function parse(examples) {
  const testCases = [];
  if (!examples) return testCases;
  for (const example of examples) {
    testCases.push({
      input: example.input,
      arguments: parseArguments(example.input),
      expectedOutput: example.output,
      hidden: false,
    });
  }
  return testCases;
}

module.exports = { parse, parseArguments };
