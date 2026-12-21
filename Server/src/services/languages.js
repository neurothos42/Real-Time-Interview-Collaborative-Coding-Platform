'use strict';

/** Language helpers from InterviewService (static members) shared by REST + WebSocket code. */
const DEFAULT_JAVA_TEMPLATE =
  'public class Main {\n' +
  '    public static void main(String[] args) {\n' +
  '        // Write your solution here\n' +
  '    }\n' +
  '}\n';

const DEFAULT_PYTHON_TEMPLATE =
  'def main():\n' +
  '    # Write your solution here\n' +
  '    pass\n\n\n' +
  'if __name__ == "__main__":\n' +
  '    main()\n';

const DEFAULT_CPP_TEMPLATE =
  '#include <iostream>\n' +
  'using namespace std;\n\n' +
  'int main() {\n' +
  '    // Write your solution here\n' +
  '    return 0;\n' +
  '}\n';

function normalizeLanguage(lang) {
  if (lang === null || lang === undefined || lang.trim() === '') return 'Java';
  const lower = lang.trim().toLowerCase();
  if (lower === 'python' || lower === 'python3') return 'Python';
  if (lower === 'cpp' || lower === 'c++') return 'C++';
  if (lower === 'java') return 'Java';
  return lang.trim();
}

function getDefaultTemplate(lang) {
  const n = normalizeLanguage(lang);
  if (n.toLowerCase() === 'python') return DEFAULT_PYTHON_TEMPLATE;
  if (n.toLowerCase() === 'c++') return DEFAULT_CPP_TEMPLATE;
  return DEFAULT_JAVA_TEMPLATE;
}

/** WebSocket InterviewCodeController.normalizeLanguage(): unknown languages fall back to Java. */
function normalizeSocketLanguage(lang) {
  if (lang === null || lang === undefined || lang.trim() === '') return 'Java';
  const lower = lang.trim().toLowerCase();
  if (lower === 'python' || lower === 'python3') return 'Python';
  if (lower === 'cpp' || lower === 'c++') return 'C++';
  return 'Java';
}

module.exports = { normalizeLanguage, getDefaultTemplate, normalizeSocketLanguage };
