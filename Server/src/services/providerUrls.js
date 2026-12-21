'use strict';

/**
 * Provider URL handling.
 *
 * The Spring backend POSTed to GEMINI_API_URL / ONLINE_COMPILER_API_URL *verbatim*, but the old
 * .env.example showed a bare Google base URL (".../v1beta") and a Judge0 URL, neither of which works
 * with that code. To keep every previously working configuration working unchanged AND make the
 * documented one work:
 *
 *   - Any URL that is NOT on Google's host is used verbatim (custom gateways/proxies keep working).
 *   - On generativelanguage.googleapis.com:
 *       .../models/<m>:generateContent   -> verbatim
 *       .../models/<m>                   -> ":generateContent" is appended
 *       .../v1beta (bare base)           -> "/models/<GEMINI_MODEL>:generateContent" is added
 *                                           (GEMINI_MODEL is then required)
 */
const GOOGLE_HOST = 'generativelanguage.googleapis.com';

/** Values copied verbatim from .env.example that were never replaced. */
const looksLikePlaceholder = (v) => /<[^>]*>|%3C|your-[a-z-]*(key|model)|change-me/i.test(String(v || ''));

/** @returns {{url?: string, changed?: boolean, error?: string}} */
function resolveGeminiUrl(rawUrl, model) {
  const raw = (rawUrl || '').trim();
  if (!raw) return { error: 'GEMINI_API_URL is not configured' };
  if (looksLikePlaceholder(raw) || looksLikePlaceholder(model)) {
    return { error: `GEMINI_API_URL / GEMINI_MODEL still contains a placeholder (${raw}). Replace <your-model> with a real model name.` };
  }
  let u;
  try {
    u = new URL(raw);
  } catch {
    return { error: `GEMINI_API_URL is not a valid URL: ${raw}` };
  }
  if (u.hostname.toLowerCase() !== GOOGLE_HOST) return { url: raw };

  const p = u.pathname.replace(/\/+$/, '');
  if (/:(generateContent|streamGenerateContent)$/.test(p)) return { url: raw };

  if (/\/models\/[^/:]+$/.test(p)) {
    u.pathname = p + ':generateContent';
    return { url: u.toString(), changed: true };
  }
  if (/\/v1(beta\d*|alpha)?$/.test(p) || p === '' || p === '/') {
    const m = (model || '').trim().replace(/^models\//, '');
    if (!m) {
      return {
        error:
          `GEMINI_API_URL (${raw}) is a base URL, so the model is unknown. Either set GEMINI_MODEL ` +
          'or use the full endpoint: https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent',
      };
    }
    u.pathname = `${p}/models/${encodeURIComponent(m)}:generateContent`;
    return { url: u.toString(), changed: true };
  }
  return { url: raw }; // unknown Google path: leave untouched, like the original
}

/** Human-readable configuration problems (logged at startup, shown by `npm run check:providers`). */
function providerWarnings(config) {
  const out = [];
  const c = config.onlineCompiler || {};
  if (!c.url) out.push('ONLINE_COMPILER_API_URL is not set: running/submitting code will fail.');
  else {
    if (/judge0|rapidapi/i.test(c.url)) {
      out.push(
        'ONLINE_COMPILER_API_URL looks like Judge0/RapidAPI. This backend sends { compiler, code, input } with the key in ' +
          'the Authorization header (OnlineCompiler.io style), which Judge0 does not understand.'
      );
    }
    try {
      const u = new URL(c.url);
      if (/(^|\.)onlinecompiler\.io$/i.test(u.hostname) && !/run-code-sync/.test(u.pathname)) {
        out.push(
          `ONLINE_COMPILER_API_URL (${c.url}) is an OnlineCompiler.io host but not the synchronous run endpoint; ` +
            'expected https://api.onlinecompiler.io/api/run-code-sync/ (this backend waits for the result in the same call).'
        );
      }
    } catch {
      out.push(`ONLINE_COMPILER_API_URL is not a valid URL: ${c.url}`);
    }
    if (!c.apiKey) out.push('ONLINE_COMPILER_API_KEY is not set.');
  }

  const g = config.gemini || {};
  if (!g.apiKey) out.push('GEMINI_API_KEY is not set: AI mock interviews will return 500.');
  else if (looksLikePlaceholder(g.apiKey)) out.push('GEMINI_API_KEY still has the example placeholder value.');
  if (c.apiKey && looksLikePlaceholder(c.apiKey)) out.push('ONLINE_COMPILER_API_KEY still has the example placeholder value.');
  const r = resolveGeminiUrl(g.url, g.model);
  if (r.error) out.push(r.error);
  else if (r.changed) out.push(`GEMINI_API_URL will be used as ${r.url} (completed from the configured value).`);
  return out;
}

module.exports = { resolveGeminiUrl, providerWarnings, looksLikePlaceholder, GOOGLE_HOST };
