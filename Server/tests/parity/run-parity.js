'use strict';
/**
 * Differential test: compares this Node port with the ORIGINAL Java classes
 * (JavaSignatureParser, ExampleParser, Java/Python/Cpp DriverGenerator) over the whole
 * problem dataset. Requires a JDK with the jdk.compiler module and the original Server/ sources.
 *
 *   node tests/parity/run-parity.js [path-to-original-Server-dir]
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const serverDir = path.resolve(process.argv[2] || path.join(ROOT, '..', 'Server'));
const javaSrc = path.join(serverDir, 'src/main/java/com/interviewplatform/backend');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'parity-'));

// ---- build the Java harness ----
const src = path.join(work, 'src');
const copy = (rel, destRel) => {
  const dest = path.join(src, destRel);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(path.join(javaSrc, rel)).filter((x) => x.endsWith('.java'))) {
    if (rel === 'model' && !['ExecutionMetadata.java', 'TestCase.java', 'Example.java'].includes(f)) continue;
    fs.copyFileSync(path.join(javaSrc, rel, f), path.join(dest, f));
  }
};
const base = 'com/interviewplatform/backend';
copy('model', `${base}/model`);
copy('candidate/codegen', `${base}/candidate/codegen`);
copy('importer/parser', `${base}/importer/parser`);
fs.mkdirSync(path.join(src, 'org/springframework/stereotype'), { recursive: true });
fs.writeFileSync(path.join(src, 'org/springframework/stereotype/Component.java'),
  'package org.springframework.stereotype;\nimport java.lang.annotation.*;\n@Retention(RetentionPolicy.RUNTIME) @Target(ElementType.TYPE)\npublic @interface Component {}\n');
fs.copyFileSync(path.join(__dirname, 'Harness.java'), path.join(src, 'Harness.java'));
const classes = path.join(work, 'classes');
fs.mkdirSync(classes);
const all = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : all.push(path.join(d, e.name)); })(src);
execFileSync('java', ['-m', 'jdk.compiler/com.sun.tools.javac.Main', '-d', classes, ...all], { stdio: 'inherit' });

// ---- cases from the real dataset ----
const dataset = path.join(ROOT, 'data/problems');
const files = fs.readdirSync(dataset).filter((f) => f.endsWith('.json')).sort();
const b64 = (s) => (s === null || s === undefined ? '-' : '+' + Buffer.from(s, 'utf8').toString('base64'));
const d64 = (s) => (s === '-' ? null : Buffer.from(s.substring(1), 'base64').toString('utf8'));
const cases = files.map((f) => JSON.parse(fs.readFileSync(path.join(dataset, f), 'utf8')));
fs.writeFileSync(path.join(work, 'in.tsv'), cases.map((j) => {
  const cs = j.code_snippets || {};
  const ex = (j.examples || []).map((e) => 'E' + e.example_text).join('\u0000');
  return [b64(cs.java ?? null), b64(cs.python3 ?? null), b64(cs.cpp ?? null), b64((j.examples || []).length ? ex : '')].join('\t');
}).join('\n') + '\n');
execFileSync('java', ['-cp', classes, 'Harness', path.join(work, 'in.tsv'), path.join(work, 'out.tsv')], { stdio: 'inherit' });

// ---- JS side ----
const sigParser = require('../../src/codegen/javaSignatureParser');
const exParser = require('../../src/codegen/exampleParser');
const { parseExampleText } = require('../../src/services/questionSeeder');
const jg = require('../../src/codegen/javaDriverGenerator');
const pg = require('../../src/codegen/pythonDriverGenerator');
const cg = require('../../src/codegen/cppDriverGenerator');
const javaList = (l) => (l === undefined || l === null ? 'null' : '[' + l.join(', ') + ']');
const desc = (m) => `${m.className}|${m.methodName}|${m.returnType}|${javaList(m.parameterTypes)}|${javaList(m.parameterNames)}`;

const expected = fs.readFileSync(path.join(work, 'out.tsv'), 'utf8').split('\n').filter(Boolean);
const labels = ['metadata', 'testcases', 'java', 'python', 'cpp', 'java(null meta)', 'python(null meta)', 'cpp(null meta)'];
let mismatches = 0;
const stats = Object.fromEntries(labels.map((l) => [l, 0]));
cases.forEach((j, i) => {
  const cs = j.code_snippets || {};
  const examples = (j.examples || []).map((e) => parseExampleText(e.example_text));
  const tcs = exParser.parse(examples);
  const meta = cs.java != null ? sigParser.parse(cs.java) : null;
  const tcd = tcs.map((t) => `${t.input}=>${javaList(t.arguments)}=>${t.expectedOutput}##`).join('');
  const got = [
    meta ? desc(meta) : '<nullmeta>', tcd,
    cs.java != null ? jg.generate(cs.java, meta, tcs) : null,
    cs.python3 != null ? pg.generate(cs.python3, meta, tcs) : null,
    cs.cpp != null ? cg.generate(cs.cpp, meta, tcs) : null,
    cs.java != null ? jg.generate(cs.java, null, tcs) : null,
    cs.python3 != null ? pg.generate(cs.python3, null, tcs) : null,
    cs.cpp != null ? cg.generate(cs.cpp, null, tcs) : null,
  ];
  const want = expected[i].split('\t').map(d64);
  got.forEach((g, k) => {
    if (g !== want[k]) {
      stats[labels[k]]++;
      if (++mismatches <= 5) {
        console.log(`MISMATCH ${files[i]} [${labels[k]}]`);
        const a = String(want[k]), b = String(g);
        let p = 0; while (p < a.length && a[p] === b[p]) p++;
        console.log('  java:', JSON.stringify(a.substring(Math.max(0, p - 40), p + 80)));
        console.log('  node:', JSON.stringify(b.substring(Math.max(0, p - 40), p + 80)));
      }
    }
  });
});
console.log(`compared ${cases.length} problems x ${labels.length} outputs; mismatches: ${mismatches}`);
console.log(stats);
process.exit(mismatches ? 1 : 0);
