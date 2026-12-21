'use strict';

/** Port of candidate.codegen.CppDriverGenerator */
const { jre, find } = require('./regex');
const { isBlank, javaTrim } = require('../utils/javaCompat');

const PUBLIC_METHOD_PATTERN = jre(
  'public\\s*:\\s*(?:[^;{}]*?\\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\([^)]*\\)\\s*(?:const\\s*)?\\{', 's');
const FALLBACK_METHOD_PATTERN = jre(
  'class\\s+Solution\\s*\\{.*?([a-zA-Z0-9_<>,:*&\\s\\[\\]]+?)\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\([^)]*\\)\\s*(?:const\\s*)?\\{', 's');
const RETURN_TYPE_PATTERN = jre(
  'public\\s*:\\s*([a-zA-Z0-9_<>,:*&\\s\\[\\]]+?)\\s+[a-zA-Z_][a-zA-Z0-9_]*\\s*\\([^)]*\\)\\s*(?:const\\s*)?\\{', 's');
const METHOD_PARAMS_PATTERN = jre(
  'class\\s+Solution\\s*\\{.*?[a-zA-Z0-9_<>,:*&\\s\\[\\]]+?\\s+[a-zA-Z_][a-zA-Z0-9_]*\\s*\\(([^)]*)\\)\\s*(?:const\\s*)?\\{', 's');

const HEADER = [
  '#include <bits/stdc++.h>\n',
  '#include <iostream>\n',
  '#include <vector>\n',
  '#include <string>\n',
  '#include <unordered_set>\n',
  'using namespace std;\n\n',
  '#pragma GCC diagnostic ignored "-Wsign-compare"\n\n',
].join('');

const PRINT_AND_BUILD_HELPERS = [
  '// Forward declarations for result printing\n',
  'template<typename T> void printResult(const T& val);\n',
  'inline void printResult(const string& val);\n',
  'inline void printResult(const char& val);\n',
  'template<typename T> void printResult(const vector<T>& vec);\n',
  'inline void printResult(ListNode* head);\n\n',
  'template<typename T>\n',
  'void printResult(const T& val) {\n',
  '    cout << boolalpha << val;\n',
  '}\n\n',
  'inline void printResult(const string& val) {\n',
  '    cout << "\\"" << val << "\\"";\n',
  '}\n\n',
  'inline void printResult(const char& val) {\n',
  '    cout << "\'" << val << "\'";\n',
  '}\n\n',
  'template<typename T>\n',
  'void printResult(const vector<T>& vec) {\n',
  '    cout << "[";\n',
  '    for (size_t i = 0; i < vec.size(); ++i) {\n',
  '        if (i > 0) cout << ",";\n',
  '        printResult(vec[i]);\n',
  '    }\n',
  '    cout << "]";\n',
  '}\n\n',
  'inline void printResult(ListNode* head) {\n',
  '    cout << "[";\n',
  '    unordered_set<ListNode*> visited;\n',
  '    ListNode* curr = head;\n',
  '    bool first = true;\n',
  '    int count = 0;\n',
  '    while (curr != nullptr && count < 10000) {\n',
  '        if (visited.count(curr)) {\n',
  '            break;\n',
  '        }\n',
  '        visited.insert(curr);\n',
  '        if (!first) cout << ",";\n',
  '        cout << curr->val;\n',
  '        first = false;\n',
  '        curr = curr->next;\n',
  '        count++;\n',
  '    }\n',
  '    cout << "]";\n',
  '}\n\n',
  '// Helper functions for building linked lists\n',
  'inline ListNode* buildListNode(const vector<int>& vals) {\n',
  '    if (vals.empty()) return nullptr;\n',
  '    ListNode* head = new ListNode(vals[0]);\n',
  '    ListNode* curr = head;\n',
  '    for (size_t i = 1; i < vals.size(); ++i) {\n',
  '        curr->next = new ListNode(vals[i]);\n',
  '        curr = curr->next;\n',
  '    }\n',
  '    return head;\n',
  '}\n\n',
  'inline vector<ListNode*> buildListNodeVector(const vector<vector<int>>& arrs) {\n',
  '    vector<ListNode*> res;\n',
  '    res.reserve(arrs.size());\n',
  '    for (const auto& arr : arrs) {\n',
  '        res.push_back(buildListNode(arr));\n',
  '    }\n',
  '    return res;\n',
  '}\n\n',
].join('');

function stripComments(code) {
  if (code === null || code === undefined) return '';
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n\r\u0085\u2028\u2029]*/g, ' ');
}

function definesStructOrClass(userCode, name) {
  if (userCode === null || userCode === undefined) return false;
  return jre('\\b(?:struct|class)\\s+' + name + '\\b').test(stripComments(userCode));
}

function generateDataStructureDeclarations(userCode) {
  if (definesStructOrClass(userCode, 'ListNode')) return '';
  return [
    '// Definition for singly-linked list (injected)\n',
    'struct ListNode {\n',
    '    int val;\n',
    '    ListNode *next;\n',
    '    ListNode() : val(0), next(nullptr) {}\n',
    '    ListNode(int x) : val(x), next(nullptr) {}\n',
    '    ListNode(int x, ListNode *next) : val(x), next(next) {}\n',
    '};\n\n',
  ].join('');
}

function toBraces(s) {
  let sb = '';
  let inQuotes = false;
  let inSingle = false;
  let escape = false;
  for (const c of s) {
    if (escape) { sb += c; escape = false; continue; }
    if (c === '\\') { sb += c; escape = true; continue; }
    if (c === '"' && !inSingle) { inQuotes = !inQuotes; sb += c; }
    else if (c === "'" && !inQuotes) { inSingle = !inSingle; sb += c; }
    else if (!inQuotes && !inSingle) {
      if (c === '[') sb += '{';
      else if (c === ']') sb += '}';
      else sb += c;
    } else sb += c;
  }
  return sb;
}

function mapParamTypeToCpp(type) {
  if (type === null || type === undefined) return null;
  type = javaTrim(type);
  if (type === 'ListNode' || type === 'ListNode*' || type === '*ListNode') return 'ListNode*';
  if (type === 'ListNode[]' || type === 'vector<ListNode*>' || type === 'List<ListNode>' || type === 'List<ListNode*>') {
    return 'vector<ListNode*>';
  }
  switch (type) {
    case 'int': return 'int';
    case 'long': return 'long long';
    case 'double': return 'double';
    case 'float': return 'float';
    case 'boolean':
    case 'bool': return 'bool';
    case 'char': return 'char';
    case 'String':
    case 'string': return 'string';
    case 'int[]': return 'vector<int>';
    case 'String[]': return 'vector<string>';
    case 'char[]': return 'vector<char>';
    case 'int[][]': return 'vector<vector<int>>';
    case 'char[][]': return 'vector<vector<char>>';
    case 'String[][]': return 'vector<vector<string>>';
    case 'List<Integer>': return 'vector<int>';
    case 'List<String>': return 'vector<string>';
    case 'List<List<Integer>>': return 'vector<vector<int>>';
    case 'List<List<String>>': return 'vector<vector<string>>';
    default:
      if (type.includes('List<List<String>>')) return 'vector<vector<string>>';
      if (type.includes('List<List<Integer>>')) return 'vector<vector<int>>';
      if (type.includes('List<String>')) return 'vector<string>';
      if (type.includes('List<Integer>')) return 'vector<int>';
      return null;
  }
}

function convertArgument(rawArg, paramType) {
  if (rawArg === null || rawArg === undefined || javaTrim(rawArg) === '') return '{}';
  rawArg = javaTrim(rawArg);
  const lower = rawArg.toLowerCase();

  let cppType = mapParamTypeToCpp(paramType);
  if (cppType === null && paramType !== null && paramType !== undefined) cppType = javaTrim(paramType);

  if (cppType === 'ListNode*') {
    if (rawArg === '[]' || lower === 'null' || lower === 'nullptr') return 'nullptr';
    if (rawArg.startsWith('[')) return 'buildListNode(vector<int>' + toBraces(rawArg) + ')';
    return 'buildListNode(' + rawArg + ')';
  }
  if (cppType === 'vector<ListNode*>') {
    if (rawArg === '[]' || lower === 'null') return 'vector<ListNode*>{}';
    if (rawArg.startsWith('[[')) return 'buildListNodeVector(vector<vector<int>>' + toBraces(rawArg) + ')';
    if (rawArg.startsWith('[')) return 'buildListNodeVector(' + rawArg + ')';
  }
  if (cppType === 'bool' || lower === 'true' || lower === 'false') return lower;
  if (cppType === 'char' || (rawArg.startsWith("'") && rawArg.endsWith("'"))) {
    if (rawArg.startsWith("'") && rawArg.endsWith("'")) return rawArg;
    return "'" + rawArg.split("'").join('') + "'";
  }
  if (cppType === 'string' || (rawArg.startsWith('"') && rawArg.endsWith('"') && !rawArg.startsWith('['))) {
    if (rawArg.startsWith('"') && rawArg.endsWith('"')) return 'string(' + rawArg + ')';
    return 'string("' + rawArg.split('"').join('') + '")';
  }
  if (rawArg.startsWith('[[')) {
    const braces = toBraces(rawArg);
    if (cppType !== null && cppType.startsWith('vector<vector<')) return cppType + braces;
    if (rawArg.includes('"')) return 'vector<vector<string>>' + braces;
    if (rawArg.includes("'")) return 'vector<vector<char>>' + braces;
    return 'vector<vector<int>>' + braces;
  }
  if (rawArg.startsWith('[')) {
    const braces = toBraces(rawArg);
    if (cppType !== null && cppType.startsWith('vector<')) return cppType + braces;
    if (rawArg.includes('"')) return 'vector<string>' + braces;
    if (rawArg.includes("'")) return 'vector<char>' + braces;
    return 'vector<int>' + braces;
  }
  return rawArg;
}

function extractMethodName(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const clean = stripComments(userCode);
  let m = find(PUBLIC_METHOD_PATTERN, clean);
  if (m) return javaTrim(m[1]);
  m = find(FALLBACK_METHOD_PATTERN, clean);
  if (m) return javaTrim(m[2]);
  return null;
}

function extractReturnType(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const m = find(RETURN_TYPE_PATTERN, stripComments(userCode));
  return m ? javaTrim(m[1]) : null;
}

function splitTopLevelCommas(s) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '<' || c === '(' || c === '[' || c === '{') depth++;
    else if (c === '>' || c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.length > 0) parts.push(cur);
  return parts;
}

function extractParameterTypes(userCode) {
  if (userCode === null || userCode === undefined) return null;
  const m = find(METHOD_PARAMS_PATTERN, stripComments(userCode));
  if (!m) return null;
  const paramsStr = javaTrim(m[1]);
  if (paramsStr === '') return [];
  const result = [];
  for (let param of splitTopLevelCommas(paramsStr)) {
    param = javaTrim(param);
    const eq = param.indexOf('=');
    if (eq !== -1) param = javaTrim(param.substring(0, eq));
    const lastSpace = param.lastIndexOf(' ');
    if (lastSpace !== -1) {
      let typePart = javaTrim(param.substring(0, lastSpace));
      typePart = javaTrim(typePart.replace(jre('^const\\s+'), ''));
      if (typePart.endsWith('&')) typePart = javaTrim(typePart.substring(0, typePart.length - 1));
      result.push(typePart);
    } else {
      result.push(param);
    }
  }
  return result;
}

function generate(userCode, metadata, testCases) {
  let source = HEADER;
  source += generateDataStructureDeclarations(userCode);
  source += userCode;
  source += '\n\n';
  source += PRINT_AND_BUILD_HELPERS;

  const has = (k) => metadata && metadata[k] !== undefined && metadata[k] !== null && !isBlank(metadata[k]);
  const methodName = has('methodName') ? metadata.methodName : extractMethodName(userCode);
  const returnType = has('returnType') ? metadata.returnType : extractReturnType(userCode);
  const isVoid = returnType !== null && returnType !== undefined && returnType.toLowerCase() === 'void';
  const paramTypes =
    metadata && Array.isArray(metadata.parameterTypes) && metadata.parameterTypes.length > 0
      ? metadata.parameterTypes
      : extractParameterTypes(userCode);

  source += 'int main() {\n';
  source += '    Solution solution;\n';

  if (testCases && testCases.length > 0 && methodName !== null && methodName !== undefined && !isBlank(methodName)) {
    for (const testCase of testCases) {
      source += '    {\n';
      const args = testCase.arguments;
      if (args && args.length > 0) {
        let callArgs = '';
        for (let i = 0; i < args.length; i++) {
          const paramType = paramTypes && i < paramTypes.length ? paramTypes[i] : null;
          const converted = convertArgument(args[i], paramType);
          source += '        auto arg' + i + ' = ' + converted + ';\n';
          if (i > 0) callArgs += ', ';
          callArgs += 'arg' + i;
        }
        if (isVoid) {
          source += '        solution.' + methodName + '(' + callArgs + ');\n';
          source += '        printResult(arg0);\n';
        } else {
          source += '        auto result = solution.' + methodName + '(' + callArgs + ');\n';
          source += '        printResult(result);\n';
        }
      } else if (isVoid) {
        source += '        solution.' + methodName + '();\n';
      } else {
        source += '        auto result = solution.' + methodName + '();\n';
        source += '        printResult(result);\n';
      }
      source += '        cout << "\\n";\n';
      source += '    }\n';
    }
  }
  source += '    return 0;\n';
  source += '}\n';
  return source;
}

module.exports = { generate, convertArgument, toBraces };
