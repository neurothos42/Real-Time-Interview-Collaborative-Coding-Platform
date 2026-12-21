#!/usr/bin/env node
'use strict';
/**
 * npm run check:providers [-- --compiler-only | --gemini-only]
 *
 * Makes REAL calls with your .env settings and tells you what is wrong, if anything:
 *   - the online compiler: runs a tiny program in each language the platform uses (3 runs)
 *   - Gemini: generates one interview question (1 call)
 * Exit code 0 = everything works, 1 = something failed.
 */
const { config } = require('../src/config/env');
const { createOnlineCompilerClient } = require('../src/services/onlineCompilerClient');
const { createGeminiService } = require('../src/services/geminiService');
const { providerWarnings, resolveGeminiUrl } = require('../src/services/providerUrls');

const args = new Set(process.argv.slice(2));
const mask = (k) => (k ? `${k.slice(0, 4)}…(${k.length} chars)` : '(not set)');
let failures = 0;
const ok = (m) => console.log(`  \u2705 ${m}`);
const bad = (m, hint) => {
  failures++;
  console.log(`  \u274c ${m}`);
  if (hint) console.log(`     \u2192 ${hint}`);
};

function compilerHint(message) {
  if (/^40[13]\b/.test(message)) return 'The provider rejected the API key. Check ONLINE_COMPILER_API_KEY (no quotes/spaces) and that it is an "API" type key.';
  if (/^404\b/.test(message)) return 'URL not found. For OnlineCompiler.io use https://api.onlinecompiler.io/api/run-code-sync/ (note the trailing slash).';
  if (/^405\b/.test(message)) return 'The endpoint exists but does not accept POST here - check the path.';
  if (/^429\b/.test(message)) return 'Rate/plan limit reached on the provider side.';
  if (/^400\b|^422\b/.test(message)) return 'The provider rejected the request body - usually an unknown compiler id; see the provider\'s compiler list.';
  if (/I\/O error/.test(message)) return 'Could not reach the URL (DNS/network/TLS/timeout). Check ONLINE_COMPILER_API_URL and your connection.';
  return undefined;
}

async function checkCompiler() {
  console.log('\nOnline compiler');
  console.log(`  URL: ${config.onlineCompiler.url || '(not set)'}`);
  console.log(`  key: ${mask(config.onlineCompiler.apiKey)}`);
  if (!config.onlineCompiler.url || !config.onlineCompiler.apiKey) return bad('ONLINE_COMPILER_API_URL / ONLINE_COMPILER_API_KEY not set');

  const client = createOnlineCompilerClient(config.onlineCompiler);
  const programs = [
    ['python-3.14', 'print("ok-python")', 'ok-python'],
    ['g++-15', '#include <iostream>\nint main(){ std::cout << "ok-cpp"; return 0; }', 'ok-cpp'],
    ['openjdk-25', 'public class Main { public static void main(String[] a) { System.out.println("ok-java"); } }', 'ok-java'],
  ];
  for (const [compiler, code, expected] of programs) {
    const t0 = Date.now();
    try {
      const r = await client.execute({ compiler, code, input: '' });
      if (!r) bad(`${compiler}: empty response body`);
      else if ((r.output || '').trim() === expected) ok(`${compiler}: output "${expected}" (status=${r.status}, exit=${r.exitCode}, ${Date.now() - t0} ms)`);
      else bad(`${compiler}: unexpected result status=${r.status} exit=${r.exitCode} output=${JSON.stringify(r.output)} error=${JSON.stringify(r.error)}`,
        'The call worked but the program did not run as expected - the compiler id may have been renamed by the provider.');
    } catch (e) {
      bad(`${compiler}: ${e.message}`, compilerHint(e.message));
      if (/^40[134]\b/.test(e.message) || /I\/O error/.test(e.message)) break; // same cause for every language
    }
  }
}

async function checkGemini() {
  console.log('\nGemini');
  const g = config.gemini;
  const r = resolveGeminiUrl(g.url, g.model);
  console.log(`  configured URL: ${g.url || '(not set)'}`);
  if (r.url) console.log(`  effective URL:  ${r.url}${r.changed ? '   (completed automatically)' : ''}`);
  console.log(`  key: ${mask(g.apiKey)}   model: ${g.model || '(from URL)'}`);
  if (r.error) return bad(r.error);
  try {
    const res = await createGeminiService(g).generateQuestions('Software Engineer', '1 year', 'EASY', 1);
    const q = res && res.questions && res.questions[0];
    if (q) ok(`generated a question: "${String(q).slice(0, 80)}"`);
    else bad('Gemini answered but returned no "questions" array', 'The model replied in an unexpected shape; try another model.');
  } catch (e) {
    const m = e.message || String(e);
    let hint;
    if (/\b(400|401|403)\b/.test(m)) hint = 'Key rejected or API not enabled for this key. Check GEMINI_API_KEY.';
    else if (/\b404\b/.test(m)) hint = 'Model or URL not found. Use a model that is currently available to your key (GEMINI_MODEL or the full URL).';
    else if (/\b429\b/.test(m)) hint = 'Quota/rate limit reached.';
    else if (/not configured/.test(m)) hint = 'Set GEMINI_API_KEY.';
    bad(m, hint);
  }
}

(async () => {
  const warnings = providerWarnings(config);
  if (warnings.length) {
    console.log('Configuration warnings');
    warnings.forEach((w) => console.log(`  \u26a0\ufe0f  ${w}`));
  }
  if (!args.has('--gemini-only')) await checkCompiler();
  if (!args.has('--compiler-only')) await checkGemini();
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll provider checks passed.');
  process.exit(failures ? 1 : 0);
})();
