'use strict';

/**
 * Port of integration.onlinecompiler.OnlineCompilerClient (RestTemplate).
 * POSTs { compiler, code, input } to the configured URL verbatim with the API key in the
 * Authorization header and maps { output, error, status, exit_code, time, memory }.
 */
const http = require('http');

/** Mimics Spring's RestClientException so callers can tell HTTP/IO failures apart. */
class RestClientError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RestClientError';
  }
}

const asString = (v) => (v === undefined || v === null ? null : typeof v === 'string' ? v : String(v));
const asInt = (v) => {
  if (v === undefined || v === null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

function createOnlineCompilerClient({ url, apiKey, timeoutMs }) {
  async function execute(request) {
    const body = JSON.stringify({
      compiler: request.compiler ?? null,
      code: request.code ?? null,
      input: request.input ?? null,
    });
    let res;
    let text;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: apiKey },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (e) {
      const reason = e.cause?.code || e.cause?.message || e.message;
      throw new RestClientError(`I/O error on POST request for "${url}": ${reason}`);
    }

    if (!res.ok) {
      const phrase = res.statusText || http.STATUS_CODES[res.status] || '';
      const preview = text ? `"${text.replace(/\n/g, '<LF>').replace(/\r/g, '<CR>')}"` : '[no body]';
      throw new RestClientError(`${res.status} ${phrase}: ${preview}`);
    }
    if (!text || !text.trim()) return null;

    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new RestClientError(`Error while extracting response for type [OnlineCompilerResponse]: ${e.message}`);
    }
    if (json === null || typeof json !== 'object') return null;
    return {
      output: asString(json.output),
      error: asString(json.error),
      status: asString(json.status),
      exitCode: asInt(json.exit_code),
      executionTime: asString(json.time),
      memory: asString(json.memory),
    };
  }
  return { execute };
}

module.exports = { createOnlineCompilerClient, RestClientError };
