'use strict';
/**
 * Differential test #2: the Java-source normalizer (InterviewService), the judge comparison helpers
 * (SubmitCodeService) and Java string/number semantics, run against code extracted VERBATIM from the
 * original Spring sources.
 *
 *   node tests/parity/run-logic-parity.js [path-to-original-Server-dir]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const serverDir = path.resolve(process.argv[2] || path.join(ROOT, '..', 'Server'));
const base = path.join(serverDir, 'src/main/java/com/interviewplatform/backend');
const read = (p) => fs.readFileSync(path.join(base, p), 'utf8').replace(/\r\n/g, '\n').split('\n');

// ---- extract the original code by markers (not by hard-coded line numbers) ----
const iv = read('interview/service/InterviewService.java');
const ivStart = iv.findIndex((l) => l.includes('private static final Pattern TYPE_DECL_PATTERN'));
let ivEnd = iv.length - 1;
while (iv[ivEnd].trim() === '') ivEnd--;
if (iv[ivEnd].trim() !== '}') throw new Error('unexpected end of InterviewService');
const normalizerSrc = iv.slice(ivStart, ivEnd).join('\n');

const sc = read('candidate/service/SubmitCodeService.java');
const jStart = sc.findIndex((l) => l.includes('private boolean compareOutputs('));
let jEnd = sc.findIndex((l, i) => i > jStart && l.includes('private String getCompiler('));
while (jEnd > jStart && sc[jEnd - 1].trim().startsWith('//')) jEnd--; // keep a leading comment out of the slice
if (jStart < 0 || jEnd <= jStart) throw new Error('could not locate judge helpers in SubmitCodeService');
const judgeSrc = sc.slice(jStart, jEnd).join('\n');

const harness = `
import java.util.*;
import java.util.regex.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

public class Harness2 {
  static class Question {
    String description, slug;
    String getDescription() { return description; }
    String getSlug() { return slug; }
  }
  // ===== verbatim from InterviewService =====
${normalizerSrc}
  // ===== verbatim from SubmitCodeService =====
${judgeSrc}

  static String d(String s) { return s.equals("-") ? null : new String(Base64.getDecoder().decode(s.substring(1)), StandardCharsets.UTF_8); }
  static String e(String s) { return s == null ? "-" : "+" + Base64.getEncoder().encodeToString(s.getBytes(StandardCharsets.UTF_8)); }

  public static void main(String[] a) throws Exception {
    Harness2 h = new Harness2();
    BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(a[0]), StandardCharsets.UTF_8));
    PrintWriter w = new PrintWriter(new OutputStreamWriter(new FileOutputStream(a[1]), StandardCharsets.UTF_8));
    String line;
    while ((line = r.readLine()) != null) {
      String[] f = line.split("\\t", -1);
      String out;
      switch (f[0]) {
        case "N": out = normalizeJavaExecutionSource(d(f[1])); break;
        case "J": { Question q = new Question(); q.description = d(f[4]); q.slug = d(f[5]);
                    out = String.valueOf(h.compareOutputs(d(f[2]), d(f[3]), q)); break; }
        case "S": { String s = d(f[1]); String[] parts = s.split("\\\\R"); out = parts.length + "|" + String.join("\\u0001", parts); break; }
        case "W": out = d(f[1]).replaceAll("\\\\s+", "").trim(); break;
        case "D": { try { out = "OK:" + Double.toString(Double.parseDouble(d(f[1]))); } catch (NumberFormatException ex) { out = "NFE"; } break; }
        case "T": out = d(f[1]).trim(); break;
        default: out = "?";
      }
      w.println(e(out));
    }
    w.flush(); w.close();
  }
}
`;

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'parity2-'));
fs.writeFileSync(path.join(work, 'Harness2.java'), harness);
const classes = path.join(work, 'classes');
fs.mkdirSync(classes);
execFileSync('java', ['-m', 'jdk.compiler/com.sun.tools.javac.Main', '-d', classes, path.join(work, 'Harness2.java')], { stdio: 'inherit' });

// ---------------- corpus ----------------
const { normalizeJavaExecutionSource } = require('../../src/services/javaSourceNormalizer');
const codeJudge = require('../../src/services/codeJudge');
const { javaSplit, javaParseDouble, javaTrim, JAVA_LINEBREAK, JAVA_WS_RUN } = require('../../src/utils/javaCompat');

const javaSources = [
  'public class Main { public static void main(String[] a) { System.out.println(1); } }',
  'import java.util.*;\nclass Helper { int x; }\npublic class Main { public static void main(String[] a){} }\n',
  'package p;\nimport java.util.*;\n// comment with class Fake { }\nclass A {}\nclass B {}\npublic class Main { void f(){ String s = "}{ class X {"; char c = \'{\'; } public static void main(String[] a){} }\ntrailing();',
  '/* block { class Q { */\nclass H {}\nclass Main { public static void main(String... args) {} }',
  'class Helper {}\nclass Main { static public void main(final String args[]) {} }',
  'class A { public static void main(String[] a){} }\nclass B { public static void main(String[] a){} }',
  'class A { public static void main(String[] a){} }\npublic class B { public static void main(String[] a){} }',
  'interface I { void f(); }\nenum E { X, Y; }\nrecord R(int a) {}\npublic class Main { public static void main(String[] a) {} }',
  'class A {}\npublic class B {}\nclass C {}',
  'class A {}\nclass B {}',
  'public class A {}\npublic class B {}',
  'class A { class Inner { public static void main(String[] a){} } }\nclass Main { public static void main(String[] a) {} }',
  'class Helper {};\npublic class Main { public static void main(String[] a){} };\n',
  'class Helper {}\r\npublic class Main {\r\n public static void main(String[] a){}\r\n}\r\n',
  'String s = """\n  class Fake { }\n  """;\nclass A {}\npublic class Main { public static void main(String[] a){} }',
  'class A { { int x = 1; } static { } }\n@SuppressWarnings("unchecked")\npublic class Main { public static void main(String[] a) {} }',
  'class A {\npublic class Main { public static void main(String[] a){} }',
  'no classes here {',
  '', '   ', '}}}{{{',
  'import java.util.*;\nimport java.io.*;\nclass A<T extends Comparable<T>> {}\npublic final class Main { public static void main(@Deprecated String[] a) {} }',
  'public class Main {\n  static class Node {}\n  public static void main(String[] a) {}\n}\nclass Extra {}',
];
const rnd = (() => { let s = 12345; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })();
function mutate(src) {
  const ops = Math.floor(rnd() * 3) + 1;
  let s = src;
  for (let i = 0; i < ops; i++) {
    const p = Math.floor(rnd() * (s.length + 1));
    const kind = Math.floor(rnd() * 5);
    if (kind === 0) s = s.slice(0, p) + s.slice(p + 1 + Math.floor(rnd() * 3));
    else if (kind === 1) s = s.slice(0, p) + ['{', '}', '"', "'", '/*', '*/', '//', 'class Z ', 'public ', '\n', '"""', ';'][Math.floor(rnd() * 12)] + s.slice(p);
    else if (kind === 2) { const q = Math.floor(rnd() * s.length); s = s.slice(0, p) + s.slice(q, q + 30) + s.slice(p); }
    else if (kind === 3) { const parts = s.split('\n'); parts.sort(() => rnd() - 0.5); s = parts.join('\n'); }
    else s = s.replace(/class (\w+)/, (m, n) => `public class ${n}`);
  }
  return s;
}
const normalizerCases = [...javaSources];
for (let i = 0; i < 3000; i++) normalizerCases.push(mutate(javaSources[Math.floor(rnd() * javaSources.length)]));
// also the real dataset starter code
for (const f of fs.readdirSync(path.join(ROOT, 'data/problems')).slice(0, 400)) {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/problems', f), 'utf8'));
  if (j.code_snippets && j.code_snippets.java) normalizerCases.push(j.code_snippets.java);
}

const nums = ['1', '1.0', '1e3', '1000', '1d', '2f', '0x1p3', '8', 'NaN', 'Infinity', '-Infinity', ' 5 ', '-0', '0', '+3', '.5', '5.', '1_0', '', 'abc', '1,5', '1e', 'e1', '0.1', '0.1000000001', '3.0000000000001', '--1', '1.5.5', '\u00a05', '١٢٣'];
const strs = ['true', 'True', 'TRUE', 'false', '"abc"', '"ABC"', '[]', '[1,2,3]', '[3,2,1]', '[[1,2],[3]]', '[[3],[2,1]]', '[[1,2],[3]]', '[1,2', '1,2]', '[ ]', '[,]', '[{a,b},{c}]', '[(1,2),(3)]', '["a","b"]', '["b","a"]', 'null', 'NULL', 'é', 'É', 'İ', 'ß', 'SS', '[1,[2,3]]', '[[2,3],1]'];
const judgeCases = [];
const pool = [...nums, ...strs];
const slugs = [null, 'two-sum', 'permutations', 'n-queens', 'subsets-ii', 'combination-sum-iii', 'zigzag'];
const descs = [null, 'return the answer', 'You may return the answer in any order.', 'ANY ORDER is fine'];
for (const e of pool) for (const a of pool) judgeCases.push([e, a, descs[0], slugs[0]]);
for (let i = 0; i < 4000; i++) judgeCases.push([pool[Math.floor(rnd() * pool.length)], pool[Math.floor(rnd() * pool.length)], descs[Math.floor(rnd() * 4)], slugs[Math.floor(rnd() * 7)]]);

const splitCases = ['', 'a', 'a\nb', 'a\r\nb', 'a\n\nb', '\n', '\n\n', 'a\n', 'a\n\n\n', '\nb', 'a\u2028b', 'a\u0085b', 'a\u000bb\fc', 'a\rb', 'a\r\n\r\nb\r\n', '[1,2]\n[3]\n\n', ' \n ', 'x\n \ny'];
const wsCases = ['a b', ' a  b ', 'a\tb\nc\rd\fe\u000Bf', 'a\u00a0b', 'a\u2003b', '\u3000x\u3000', 'x\u2028y', '  ', ''];
const trimCases = ['  a  ', '\u00a0a\u00a0', '\u0000a\u001f', '\ufeffa', 'a\u2003', '\t\n a \r\n'];

const e64 = (s) => (s === null || s === undefined ? '-' : '+' + Buffer.from(s, 'utf8').toString('base64'));
const d64 = (s) => (s === '-' ? null : Buffer.from(s.substring(1), 'base64').toString('utf8'));

const lines = [];
const expectJs = [];
normalizerCases.forEach((s) => { lines.push(['N', e64(s)].join('\t')); expectJs.push(normalizeJavaExecutionSource(s)); });
judgeCases.forEach(([e, a, d, s]) => {
  lines.push(['J', '', e64(e), e64(a), e64(d), e64(s)].join('\t'));
  expectJs.push(String(codeJudge.compareOutputs(e, a, d === null && s === null ? { description: null, slug: null } : { description: d, slug: s })));
});
splitCases.forEach((s) => { lines.push(['S', e64(s)].join('\t')); const p = javaSplit(s, JAVA_LINEBREAK); expectJs.push(p.length + '|' + p.join('\u0001')); });
wsCases.forEach((s) => { lines.push(['W', e64(s)].join('\t')); expectJs.push(javaTrim(s.replace(JAVA_WS_RUN, ''))); });
trimCases.forEach((s) => { lines.push(['T', e64(s)].join('\t')); expectJs.push(javaTrim(s)); });
nums.forEach((s) => { lines.push(['D', e64(s)].join('\t')); const v = javaParseDouble(s); expectJs.push(v === undefined ? 'NFE' : 'OK:' + javaDoubleToString(v)); });

// Double.toString() differs from JS for exponents; compare numerically instead
function javaDoubleToString(v) {
  if (Number.isNaN(v)) return 'NaN';
  if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
  return String(Object.is(v, -0) ? -0 : v);
}
function normalizeJavaNumber(s) { // "OK:1.0E3" -> "OK:1000"
  if (!s.startsWith('OK:')) return s;
  const v = s.substring(3);
  if (v === 'NaN' || v === 'Infinity' || v === '-Infinity') return s;
  return 'OK:' + String(Number(v.replace('E', 'e')));
}

fs.writeFileSync(path.join(work, 'in.tsv'), lines.join('\n') + '\n');
execFileSync('java', ['-cp', classes, 'Harness2', path.join(work, 'in.tsv'), path.join(work, 'out.tsv')], { stdio: 'inherit' });
const out = fs.readFileSync(path.join(work, 'out.tsv'), 'utf8').split('\n').filter(Boolean).map(d64);

let bad = 0;
const byMode = {};
lines.forEach((l, i) => {
  const mode = l[0];
  byMode[mode] = byMode[mode] || { n: 0, bad: 0 };
  byMode[mode].n++;
  let want = out[i];
  let got = expectJs[i];
  if (mode === 'D') { want = normalizeJavaNumber(want); got = normalizeJavaNumber(got); }
  if (want !== got) {
    byMode[mode].bad++;
    if (++bad <= 8) console.log(`MISMATCH [${mode}] case#${i}\n  input: ${JSON.stringify(d64(l.split('\t')[1] === '' ? l.split('\t')[2] : l.split('\t')[1])).slice(0, 200)}\n  java: ${JSON.stringify(want).slice(0, 300)}\n  node: ${JSON.stringify(got).slice(0, 300)}`);
  }
});
console.log(byMode);
console.log(`compared ${lines.length} cases; mismatches: ${bad}`);
process.exit(bad ? 1 : 0);
