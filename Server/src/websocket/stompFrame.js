'use strict';

/**
 * Minimal STOMP 1.2 codec (frames, header escaping, heart-beat EOLs, content-length framing).
 */

const NUL = 0x00;
const LF = 0x0a;
const CR = 0x0d;

function unescapeHeader(s) {
  return s.replace(/\\(r|n|c|\\)/g, (_, c) => ({ r: '\r', n: '\n', c: ':', '\\': '\\' }[c]));
}
function escapeHeader(s) {
  return String(s).replace(/[\\\r\n:]/g, (c) => ({ '\\': '\\\\', '\r': '\\r', '\n': '\\n', ':': '\\c' }[c]));
}

class StompParseError extends Error {}

/** Incremental parser: feed() Buffers, collect complete frames. */
class StompParser {
  constructor({ maxFrameBytes = 1024 * 1024 } = {}) {
    this.buf = Buffer.alloc(0);
    this.maxFrameBytes = maxFrameBytes;
  }

  /** @returns {{command:string, headers:Object<string,string>, body:string}[]} */
  feed(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames = [];
    for (;;) {
      // Skip heart-beat EOLs between frames
      let start = 0;
      while (start < this.buf.length && (this.buf[start] === LF || this.buf[start] === CR)) start++;
      if (start > 0) this.buf = this.buf.subarray(start);
      if (this.buf.length === 0) break;

      // headers end at the first blank line
      let headEnd = -1;
      let sepLen = 0;
      for (let i = 0; i < this.buf.length - 1; i++) {
        if (this.buf[i] === LF && this.buf[i + 1] === LF) { headEnd = i; sepLen = 2; break; }
        if (this.buf[i] === LF && this.buf[i + 1] === CR && this.buf[i + 2] === LF) { headEnd = i; sepLen = 3; break; }
      }
      if (headEnd === -1) {
        if (this.buf.length > this.maxFrameBytes) throw new StompParseError('Frame too large');
        break;
      }

      const headText = this.buf.subarray(0, headEnd).toString('utf8');
      const lines = headText.split(/\r?\n/);
      const command = lines[0].trim();
      if (!/^[A-Z]+$/.test(command)) throw new StompParseError(`Illegal STOMP command '${command.substring(0, 30)}'`);
      const noEscape = command === 'CONNECT' || command === 'CONNECTED' || command === 'STOMP';
      const headers = {};
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const idx = line.indexOf(':');
        if (idx < 0) throw new StompParseError(`Illegal header: '${line.substring(0, 50)}'`);
        const k = noEscape ? line.substring(0, idx) : unescapeHeader(line.substring(0, idx));
        const v = noEscape ? line.substring(idx + 1) : unescapeHeader(line.substring(idx + 1));
        if (!(k in headers)) headers[k] = v; // first occurrence wins (spec)
      }

      const bodyStart = headEnd + sepLen;
      let bodyEnd;
      let frameEnd;
      const cl = headers['content-length'] !== undefined ? parseInt(headers['content-length'], 10) : NaN;
      if (Number.isInteger(cl) && cl >= 0) {
        if (bodyStart + cl + 1 > this.buf.length) {
          if (bodyStart + cl + 1 > this.maxFrameBytes) throw new StompParseError('Frame too large');
          break;
        }
        if (this.buf[bodyStart + cl] !== NUL) throw new StompParseError('Frame must be terminated with a null octet');
        bodyEnd = bodyStart + cl;
        frameEnd = bodyEnd + 1;
      } else {
        const nul = this.buf.indexOf(NUL, bodyStart);
        if (nul === -1) {
          if (this.buf.length > this.maxFrameBytes) throw new StompParseError('Frame too large');
          break;
        }
        bodyEnd = nul;
        frameEnd = nul + 1;
      }
      if (frameEnd > this.maxFrameBytes) throw new StompParseError('Frame too large');
      frames.push({ command, headers, body: this.buf.subarray(bodyStart, bodyEnd).toString('utf8') });
      this.buf = this.buf.subarray(frameEnd);
    }
    return frames;
  }
}

/** Serialises a frame to a string (sent as a WebSocket text message). */
function serializeFrame(command, headers = {}, body = '') {
  const noEscape = command === 'CONNECTED';
  let out = command + '\n';
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || v === null) continue;
    out += (noEscape ? k : escapeHeader(k)) + ':' + (noEscape ? v : escapeHeader(v)) + '\n';
  }
  return out + '\n' + body + '\0';
}

module.exports = { StompParser, StompParseError, serializeFrame, escapeHeader, unescapeHeader };
