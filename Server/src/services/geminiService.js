'use strict';

/** Port of bot.service.GeminiService - Gemini is called once per generate and once per evaluate. */
const { ApiError } = require('../utils/errors');
const prompts = require('./geminiPrompts');
const jsonParser = require('./geminiJsonParser');
const { resolveGeminiUrl } = require('./providerUrls');
const logger = require('../utils/logger');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = new Set([500, 502, 503, 504]);

/** Plain-language explanation of the most common Gemini failures (appended to the error message). */
function hintFor(status, body) {
  const b = String(body || '');
  if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(b)) return 'The API key is not valid: check GEMINI_API_KEY.';
  if (status === 400) return 'Gemini rejected the request (check that the model supports JSON output).';
  if (status === 401 || status === 403) return 'The API key was rejected or the Generative Language API is not enabled for it: check GEMINI_API_KEY.';
  if (status === 404) return 'Model or URL not found: set GEMINI_MODEL (or the full GEMINI_API_URL) to a model that is currently available to your key.';
  if (status === 429) return 'Quota or rate limit reached on your Gemini key; wait a moment or check your plan.';
  if (TRANSIENT.has(status)) return 'Gemini is temporarily unavailable or overloaded; try again in a moment.';
  return null;
}

function createGeminiService({ url, apiKey, timeoutMs, model, retryDelayMs = 1000 }) {
  async function callGemini(prompt) {
    if (!apiKey || apiKey.trim() === '') {
      throw new ApiError('Gemini API key is not configured on the server', 500);
    }
    const target = resolveGeminiUrl(url, model);
    if (target.error) throw new ApiError(target.error, 500);
    const body = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, responseMimeType: 'application/json' },
    };

    // Up to 2 attempts: a transient Google-side failure (5xx / network) is retried once.
    let res;
    let text;
    for (let attempt = 1; attempt <= 2; attempt++) {
      res = undefined;
      let netError;
      try {
        // Non-Google URLs are used verbatim; Google base/model URLs are completed (see providerUrls.js).
        res = await fetch(target.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        text = await res.text();
      } catch (e) {
        netError = e.cause?.code || e.message;
      }
      const transient = netError !== undefined || (res && TRANSIENT.has(res.status));
      if (transient && attempt === 1) {
        logger.warn(`Gemini call failed (${netError ?? res.status}); retrying once...`);
        await sleep(retryDelayMs);
        continue;
      }
      if (netError !== undefined) {
        logger.error(`Gemini call failed: ${netError} (URL: ${target.url})`);
        throw new ApiError(`Failed to reach Gemini API: ${netError}. Check your internet connection and GEMINI_API_URL.`, 502);
      }
      break;
    }
    if (!res.ok) {
      const hint = hintFor(res.status, text);
      logger.error(`Gemini API returned ${res.status} for ${target.url}: ${String(text).slice(0, 500)}${hint ? ` | HINT: ${hint}` : ''}`);
      const shown = String(text).length > 300 ? String(text).slice(0, 300) + '…' : text;
      throw new ApiError(`Failed to reach Gemini API: ${res.status} ${res.statusText || ''}: "${shown}"${hint ? ' — ' + hint : ''}`, 502);
    }
    if (!text) throw new ApiError('Gemini API returned an error response', 502);

    let root;
    try {
      root = JSON.parse(text);
    } catch (e) {
      throw new ApiError(`Failed to parse Gemini API response envelope: ${e.message}`, 502);
    }
    // First text part that is not a "thought" part (reasoning models may emit one before the answer).
    const parts = root?.candidates?.[0]?.content?.parts;
    const part = Array.isArray(parts) ? parts.find((p) => p && p.thought !== true && typeof p.text === 'string' && p.text.trim() !== '') : undefined;
    if (!part) {
      const reason = root?.candidates?.[0]?.finishReason || root?.promptFeedback?.blockReason;
      logger.error(`Gemini response had no text content${reason ? ` (reason: ${reason})` : ''}: ${String(text).slice(0, 300)}`);
      throw new ApiError(`Gemini API response did not contain text content${reason ? ` (reason: ${reason})` : ''}`, 502);
    }
    return String(part.text);
  }

  async function generateQuestions(role, experience, difficulty, questionCount) {
    const prompt = prompts.format(prompts.GENERATE_QUESTIONS, questionCount, role, experience, difficulty);
    return jsonParser.parse(await callGemini(prompt));
  }

  async function evaluateAnswers(role, experience, difficulty, questions, answers) {
    let qa = '';
    for (let i = 0; i < questions.length; i++) {
      const key = String(i + 1);
      const answer = Object.prototype.hasOwnProperty.call(answers, key) && answers[key] != null
        ? answers[key]
        : '(no answer provided)';
      qa += `Q${i + 1}: ${questions[i]}\n`;
      qa += `A${i + 1}: ${answer}\n\n`;
    }
    const prompt = prompts.format(prompts.EVALUATE_ANSWERS, role, experience, difficulty, qa.trim());
    return jsonParser.parse(await callGemini(prompt));
  }

  return { generateQuestions, evaluateAnswers };
}

module.exports = { createGeminiService };
