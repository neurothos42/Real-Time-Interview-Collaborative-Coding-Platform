'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');

const { startFakeCompiler, startFakeGemini } = require('./helpers');
const { resolveGeminiUrl, providerWarnings } = require('../../src/services/providerUrls');
const { createGeminiService } = require('../../src/services/geminiService');

const G = 'https://generativelanguage.googleapis.com';

test('gemini URL resolution: full endpoints untouched, model URLs and bare bases completed, others verbatim', () => {
  const full = `${G}/v1beta/models/some-model:generateContent`;
  assert.deepEqual(resolveGeminiUrl(full, ''), { url: full });
  assert.deepEqual(resolveGeminiUrl(`${full}?alt=json`, ''), { url: `${full}?alt=json` });
  assert.deepEqual(resolveGeminiUrl(`${G}/v1beta/models/some-model`, ''), { url: full, changed: true });
  assert.deepEqual(resolveGeminiUrl(`${G}/v1beta`, 'some-model'), { url: full, changed: true });
  assert.deepEqual(resolveGeminiUrl(`${G}/v1beta/`, 'models/some-model'), { url: full, changed: true });
  assert.match(resolveGeminiUrl(`${G}/v1beta`, '').error, /set GEMINI_MODEL/);
  assert.match(resolveGeminiUrl('', 'm').error, /not configured/);
  assert.match(resolveGeminiUrl('not a url', 'm').error, /not a valid URL/);
  // a custom gateway is the caller's business: used exactly as configured (Spring behaviour)
  assert.deepEqual(resolveGeminiUrl('https://my-gateway.example.com/gemini', ''), { url: 'https://my-gateway.example.com/gemini' });
});

test('gemini client calls the effective URL (stubbed fetch) with the key header', async () => {
  const realFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, opts) => {
    seen.push([url, opts.headers['x-goog-api-key']]);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"questions":["q?"]}' }] } }] }), { status: 200 });
  };
  try {
    const svc = createGeminiService({ url: `${G}/v1beta`, apiKey: 'K', timeoutMs: 5000, model: 'm1' });
    assert.deepEqual(await svc.generateQuestions('r', 'e', 'EASY', 1), { questions: ['q?'] });
    assert.deepEqual(seen[0], [`${G}/v1beta/models/m1:generateContent`, 'K']);
    // base URL without a model: clear 500, and no network call is made
    const bad = createGeminiService({ url: `${G}/v1beta`, apiKey: 'K', timeoutMs: 5000, model: '' });
    await assert.rejects(() => bad.generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 500 && /GEMINI_MODEL/.test(e.message));
    assert.equal(seen.length, 1);
  } finally {
    global.fetch = realFetch;
  }
});

test('startup warnings describe common misconfigurations', () => {
  const base = { onlineCompiler: { url: 'https://api.onlinecompiler.io/api/run-code-sync/', apiKey: 'k' }, gemini: { url: `${G}/v1beta/models/m:generateContent`, apiKey: 'g', model: '' } };
  assert.deepEqual(providerWarnings(base), []);
  assert.match(providerWarnings({ ...base, onlineCompiler: { url: 'https://judge0-ce.p.rapidapi.com/submissions', apiKey: 'k' } }).join(' '), /Judge0/);
  assert.match(providerWarnings({ ...base, onlineCompiler: { url: 'https://api.onlinecompiler.io/api/run-code/', apiKey: 'k' } }).join(' '), /synchronous run endpoint/);
  assert.match(providerWarnings({ ...base, onlineCompiler: { url: '', apiKey: '' } }).join(' '), /ONLINE_COMPILER_API_URL is not set/);
  assert.match(providerWarnings({ ...base, gemini: { url: `${G}/v1beta`, apiKey: '', model: '' } }).join(' '), /GEMINI_API_KEY is not set[\s\S]*GEMINI_MODEL/);
  assert.match(providerWarnings({ ...base, gemini: { url: `${G}/v1beta`, apiKey: 'g', model: 'm' } }).join(' '), /will be used as .*models\/m:generateContent/);
});

// ---- the check-providers command against local fakes ----
let compiler, gemini;
before(async () => {
  compiler = await startFakeCompiler();
  gemini = await startFakeGemini();
});
after(async () => {
  await compiler.close();
  await gemini.close();
});

const script = path.join(__dirname, '..', '..', 'scripts', 'check-providers.js');
/** Async on purpose: the fake providers live in THIS process, so the event loop must stay free. */
function runCheck(env, args = []) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: path.join(__dirname, '..', '..'), env: { PATH: process.env.PATH, ...env } });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), 100000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

test('check:providers passes against working providers and runs every language', async () => {
  const r = await runCheck({ ONLINE_COMPILER_API_URL: compiler.url, ONLINE_COMPILER_API_KEY: 'testkey', GEMINI_API_URL: gemini.url, GEMINI_API_KEY: 'gk' });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /python-3\.14: output "ok-python"/);
  assert.match(r.out, /g\+\+-15: output "ok-cpp"/);
  assert.match(r.out, /openjdk-25: output "ok-java"/);
  assert.match(r.out, /generated a question: "Question 1\?"/);
  assert.match(r.out, /All provider checks passed/);
  assert.equal(r.out.includes('testkey'), false, 'the key is masked in the output');
});

test('check:providers diagnoses a rejected key, a missing model and an unreachable URL', async () => {
  let r = await runCheck({ ONLINE_COMPILER_API_URL: compiler.url, ONLINE_COMPILER_API_KEY: 'wrong', GEMINI_API_URL: gemini.url, GEMINI_API_KEY: 'gk' }, ['--compiler-only']);
  assert.equal(r.code, 1);
  assert.match(r.out, /401 Unauthorized/);
  assert.match(r.out, /rejected the API key/);

  r = await runCheck({ GEMINI_API_URL: `${G}/v1beta`, GEMINI_API_KEY: 'gk' }, ['--gemini-only']);
  assert.equal(r.code, 1);
  assert.match(r.out, /set GEMINI_MODEL/);

  r = await runCheck({ ONLINE_COMPILER_API_URL: 'http://127.0.0.1:1/x', ONLINE_COMPILER_API_KEY: 'k' }, ['--compiler-only']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Could not reach the URL/);

  r = await runCheck({}, ['--compiler-only']);
  assert.equal(r.code, 1);
  assert.match(r.out, /ONLINE_COMPILER_API_URL is not set/);
});

// ---------------- failure diagnostics (the "502 in AI interview" class of problems) ----------------
const envelope = (text, extra = {}) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text, ...extra }] } }] }), { status: 200 });

async function withFetch(impl, fn) {
  const real = global.fetch;
  const calls = [];
  global.fetch = async (url, opts) => { calls.push(url); return impl(calls.length, url, opts); };
  try { return await fn(calls); } finally { global.fetch = real; }
}
const svc = (over = {}) => createGeminiService({ url: `${G}/v1beta/models/m:generateContent`, apiKey: 'K', timeoutMs: 5000, retryDelayMs: 0, ...over });

test('a leftover <your-model> placeholder is caught before any network call', async () => {
  const url = `${G}/v1beta/models/<your-model>:generateContent`;
  assert.match(resolveGeminiUrl(url, '').error, /placeholder/);
  assert.match(providerWarnings({ onlineCompiler: { url: 'https://x', apiKey: 'k' }, gemini: { url, apiKey: 'g', model: '' } }).join(' '), /placeholder/);
  assert.match(providerWarnings({ onlineCompiler: { url: 'https://x', apiKey: 'k' }, gemini: { url: `${G}/v1beta/models/m:generateContent`, apiKey: 'your-gemini-api-key', model: '' } }).join(' '), /GEMINI_API_KEY still has the example/);
  await withFetch(() => { throw new Error('must not be called'); }, async (calls) => {
    await assert.rejects(() => svc({ url }).generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 500 && /placeholder/.test(e.message));
    assert.equal(calls.length, 0);
  });
});

test('Google errors become actionable 502 messages with hints; 4xx are not retried', async () => {
  const cases = [
    [404, '{"error":{"message":"models/m is not found"}}', /404.*not found.*set GEMINI_MODEL/s],
    [400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}', /API key is not valid: check GEMINI_API_KEY/],
    [403, '{"error":{"message":"denied"}}', /key was rejected/],
    [429, '{"error":{"message":"quota"}}', /Quota or rate limit/],
  ];
  for (const [status, body, re] of cases) {
    await withFetch(() => new Response(body, { status }), async (calls) => {
      await assert.rejects(() => svc().generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 502 && /^Failed to reach Gemini API: /.test(e.message) && re.test(e.message));
      assert.equal(calls.length, 1, `HTTP ${status} must not be retried`);
    });
  }
});

test('transient 503 is retried once; persistent 503 reports a hint', async () => {
  await withFetch((n) => (n === 1 ? new Response('overloaded', { status: 503 }) : envelope('{"questions":["ok?"]}')), async (calls) => {
    assert.deepEqual(await svc().generateQuestions('r', 'e', 'EASY', 1), { questions: ['ok?'] });
    assert.equal(calls.length, 2);
  });
  await withFetch(() => new Response('overloaded', { status: 503 }), async (calls) => {
    await assert.rejects(() => svc().generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 502 && /temporarily unavailable/.test(e.message));
    assert.equal(calls.length, 2);
  });
  await withFetch((n) => { if (n === 1) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); return envelope('{"questions":["net?"]}'); }, async (calls) => {
    assert.deepEqual(await svc().generateQuestions('r', 'e', 'EASY', 1), { questions: ['net?'] });
    assert.equal(calls.length, 2);
  });
});

test('network failure after retry is reported clearly; "thought" parts and blocked responses are handled', async () => {
  await withFetch(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); }, async () => {
    await assert.rejects(() => svc().generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 502 && /ENOTFOUND.*Check your internet connection/.test(e.message));
  });
  const withThought = new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'thinking...', thought: true }, { text: '{"questions":["real?"]}' }] } }] }), { status: 200 });
  await withFetch(() => withThought, async () => {
    assert.deepEqual(await svc().generateQuestions('r', 'e', 'EASY', 1), { questions: ['real?'] });
  });
  await withFetch(() => new Response(JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } }), { status: 200 }), async () => {
    await assert.rejects(() => svc().generateQuestions('r', 'e', 'EASY', 1), (e) => e.status === 502 && /reason: SAFETY/.test(e.message));
  });
});
