'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { StompParser, StompParseError, serializeFrame } = require('../../src/websocket/stompFrame');
const { antToRegExp, RULES } = require('../../src/middleware/authorize');
const { javaSplit, javaParseDouble, javaTrim, isBlank, JAVA_LINEBREAK } = require('../../src/utils/javaCompat');
const { localDateTimeString, instantString, formatMonthDayYear, formatMonthDayYearAtTime } = require('../../src/utils/dates');
const { loadConfig, assertRequiredConfig } = require('../../src/config/env');
const { buildOriginMatcher } = require('../../src/websocket/stompServer');
const { MessageBroker } = require('../../src/websocket/broker');
const { compareOutputs, classifyFailure, extractTopLevelItems } = require('../../src/services/codeJudge');
const { parseExampleText } = require('../../src/services/questionSeeder');
const { toInteger } = require('../../src/services/interviewService');
const geminiParser = require('../../src/services/geminiJsonParser');

// ---------------- STOMP codec ----------------
test('stomp parser: frames split across chunks, heart-beat EOLs, content-length with multibyte body', () => {
  const p = new StompParser();
  const body = '{"t":"日本語"}';
  const raw = Buffer.from(`\n\r\nSEND\ndestination:/app/x\ncontent-length:${Buffer.byteLength(body)}\n\n${body}\0\nSUBSCRIBE\nid:0\ndestination:/topic/a\n\n\0`);
  const out = [];
  for (let i = 0; i < raw.length; i += 7) out.push(...p.feed(raw.subarray(i, i + 7)));
  assert.equal(out.length, 2);
  assert.deepEqual([out[0].command, out[0].headers.destination, out[0].body], ['SEND', '/app/x', body]);
  assert.deepEqual([out[1].command, out[1].headers.id], ['SUBSCRIBE', '0']);
});

test('stomp parser: body may contain NUL when content-length is given; CRLF headers; header escapes; first header wins', () => {
  const p = new StompParser();
  const f = p.feed(Buffer.from('SEND\r\ndestination:/a\\cb\r\nfoo:1\r\nfoo:2\r\ncontent-length:3\r\n\r\na\0b\0'));
  assert.equal(f.length, 1);
  assert.equal(f[0].headers.destination, '/a:b');
  assert.equal(f[0].headers.foo, '1');
  assert.equal(f[0].body, 'a\0b');
});

test('stomp parser: rejects garbage and oversize frames', () => {
  assert.throws(() => new StompParser().feed(Buffer.from('hello world\n\n\0')), StompParseError);
  assert.throws(() => new StompParser().feed(Buffer.from('SEND\nnocolon\n\n\0')), StompParseError);
  assert.throws(() => new StompParser({ maxFrameBytes: 50 }).feed(Buffer.from('SEND\ndestination:/a\n' + 'x'.repeat(100))), StompParseError);
  assert.throws(() => new StompParser().feed(Buffer.from('SEND\ncontent-length:2\n\nabc\0')), /null octet/);
});

test('stomp serializer: MESSAGE headers escaped, CONNECTED not', () => {
  assert.equal(serializeFrame('MESSAGE', { destination: '/t', 'x:y': 'a\nb' }, 'hi'), 'MESSAGE\ndestination:/t\nx\\cy:a\\nb\n\nhi\0');
  assert.equal(serializeFrame('CONNECTED', { version: '1.2', 'heart-beat': '0,0' }), 'CONNECTED\nversion:1.2\nheart-beat:0,0\n\n\0');
});

// ---------------- broker ----------------
test('broker: exact + ant-pattern subscriptions, unsubscribe, session removal', () => {
  const b = new MessageBroker();
  const got = [];
  const sess = (id) => ({ id, sendMessage: (sub, dest, body) => got.push([id, sub, dest, body]) });
  const s1 = sess('s1');
  const s2 = sess('s2');
  b.subscribe(s1, 'a', '/topic/interview/R1/chat');
  b.subscribe(s2, 'b', '/topic/interview/*/chat');
  b.subscribe(s2, 'c', '/topic/other');
  assert.equal(b.convertAndSend('/topic/interview/R1/chat', { x: 1 }), 2);
  assert.equal(b.convertAndSend('/topic/interview/R2/chat', 'raw'), 1);
  assert.deepEqual(got.map((g) => [g[0], g[1], g[3]]), [['s1', 'a', '{"x":1}'], ['s2', 'b', '{"x":1}'], ['s2', 'b', 'raw']]);
  b.unsubscribe(s1, 'a');
  assert.equal(b.convertAndSend('/topic/interview/R1/chat', {}), 1);
  b.removeSession(s2);
  assert.equal(b.subscriptionCount, 0);
});

test('origin matcher: exact, wildcard, same-origin, no-origin', () => {
  const m = buildOriginMatcher(['http://localhost:5173', 'https://*.example.com']);
  assert.equal(m(undefined, 'h'), true);
  assert.equal(m('http://localhost:5173', 'x'), true);
  assert.equal(m('http://localhost:5173/', 'x'), true);
  assert.equal(m('https://app.example.com', 'x'), true);
  assert.equal(m('https://example.com.evil.io', 'x'), false);
  assert.equal(m('http://evil.com', 'x'), false);
  assert.equal(m('http://api.local:8080', 'api.local:8080'), true);
});

// ---------------- authorization patterns ----------------
test('ant patterns: * is one segment, /** matches the base and anything below', () => {
  const r = antToRegExp('/api/interviews/*/score');
  assert.ok(r.test('/api/interviews/R1/score'));
  assert.ok(!r.test('/api/interviews/a/b/score'));
  assert.ok(!r.test('/api/interviews//score'));
  const g = antToRegExp('/api/interviewer/**');
  assert.ok(g.test('/api/interviewer') && g.test('/api/interviewer/x/y') && !g.test('/api/interviewers'));
  assert.ok(antToRegExp('/api/a.b').test('/api/a.b') && !antToRegExp('/api/a.b').test('/api/axb'));
  assert.equal(RULES.at(-1).access.type, 'authenticated', 'default is deny-by-default (authenticated)');
});

// ---------------- Java compat ----------------
test('javaSplit mirrors String.split(regex) semantics', () => {
  assert.deepEqual(javaSplit('', /,/), ['']);
  assert.deepEqual(javaSplit('a,b,,', /,/), ['a', 'b']);
  assert.deepEqual(javaSplit(',a', /,/), ['', 'a']);
  assert.deepEqual(javaSplit(',', /,/), []);
  assert.deepEqual(javaSplit('a\r\nb\n\nc\n', JAVA_LINEBREAK), ['a', 'b', '', 'c']);
  assert.deepEqual(javaSplit('abc', /x/), ['abc']);
});

test('javaParseDouble mirrors Double.parseDouble', () => {
  for (const [s, v] of [['1', 1], [' 2.5 ', 2.5], ['1e3', 1000], ['1d', 1], ['3F', 3], ['.5', 0.5], ['5.', 5], ['+7', 7], ['0x1p3', 8]]) assert.equal(javaParseDouble(s), v, s);
  assert.ok(Number.isNaN(javaParseDouble('NaN')));
  assert.equal(javaParseDouble('-Infinity'), -Infinity);
  for (const s of ['', '  ', 'abc', '1,5', '1e', '1_0', '0x10', null, undefined, '1 2']) assert.equal(javaParseDouble(s), undefined, String(s));
});

test('javaTrim / isBlank follow Java (NBSP is not whitespace; control chars are trimmed)', () => {
  assert.equal(javaTrim('\u0001 a \u001f'), 'a');
  assert.equal(javaTrim('\u00a0a\u00a0'), '\u00a0a\u00a0');
  assert.equal(isBlank(' \t\n'), true);
  assert.equal(isBlank('\u00a0'), false);
  assert.equal(isBlank(null), true);
});

// ---------------- dates ----------------
test('date formats: Jackson LocalDateTime/Instant, en-US display patterns', () => {
  const d = new Date(2026, 0, 5, 15, 7, 9, 120); // local time
  assert.equal(localDateTimeString(d), '2026-01-05T15:07:09.12');
  assert.equal(localDateTimeString(new Date(2026, 0, 5, 15, 7, 9, 0)), '2026-01-05T15:07:09');
  assert.equal(localDateTimeString(new Date(2026, 0, 5, 15, 7, 9, 5)), '2026-01-05T15:07:09.005');
  assert.equal(localDateTimeString(null), null);
  assert.equal(instantString(new Date(Date.UTC(2026, 11, 12, 1, 2, 3, 400))), '2026-12-12T01:02:03.4Z');
  assert.equal(instantString(new Date(Date.UTC(2026, 11, 12, 1, 2, 3, 0))), '2026-12-12T01:02:03Z');
  assert.equal(formatMonthDayYear(d), 'Jan 05, 2026');
  assert.equal(formatMonthDayYearAtTime(d), 'Jan 05, 2026 at 03:07 PM');
  assert.equal(formatMonthDayYearAtTime(new Date(2026, 5, 9, 0, 30)), 'Jun 09, 2026 at 12:30 AM');
  assert.equal(formatMonthDayYearAtTime(new Date(2026, 5, 9, 12, 0)), 'Jun 09, 2026 at 12:00 PM');
});

// ---------------- config ----------------
test('config: defaults, origin list parsing, fail-fast on missing/short secrets', () => {
  const c = loadConfig({ MONGODB_URI: 'mongodb://x/db', JWT_SECRET: 'a'.repeat(32) });
  assert.equal(c.port, 8080);
  assert.deepEqual(c.corsAllowedOrigins, ['http://localhost:5173']);
  assert.equal(c.seedQuestionsEnabled, true);
  assert.doesNotThrow(() => assertRequiredConfig(c));
  assert.deepEqual(loadConfig({ CORS_ALLOWED_ORIGINS: ' https://a.com , ,https://b.com ' }).corsAllowedOrigins, ['https://a.com', 'https://b.com']);
  assert.equal(loadConfig({ SEED_QUESTIONS_ENABLED: 'false' }).seedQuestionsEnabled, false);
  assert.throws(() => assertRequiredConfig(loadConfig({})), /MONGODB_URI is required; JWT_SECRET is required/);
  assert.throws(() => assertRequiredConfig(loadConfig({ MONGODB_URI: 'm', JWT_SECRET: 'short' })), /at least 32 bytes/);
});

// ---------------- judge helpers ----------------
test('judge: comparison rules', () => {
  const q = (o = {}) => ({ description: '', slug: '', ...o });
  assert.equal(compareOutputs('true', 'TRUE', q()), true);
  assert.equal(compareOutputs('1', '1.0', q()), true);
  assert.equal(compareOutputs('[1,2]', '[2,1]', q()), false);
  assert.equal(compareOutputs('[1,2]', '[2,1]', q({ slug: 'subsets-ii' })), true);
  assert.equal(compareOutputs('[[1,2],[3]]', '[[3],[1,2]]', q({ description: 'Return in Any Order' })), true);
  assert.equal(compareOutputs('[[1,2],[3]]', '[[3],[2,1]]', q({ description: 'any order' })), false);
  assert.deepEqual(extractTopLevelItems('[[1,2],[3],{4,5}]'), ['[1,2]', '[3]', '{4,5}']);
  assert.equal(classifyFailure({ error: 'Exception in thread "main"', exitCode: 1 }).status, 'Runtime Error');
  assert.equal(classifyFailure({ error: 'Main.java:3: error: boom', exitCode: 1 }).status, 'Compilation Error');
});

test('seeder: example text parsing', () => {
  assert.deepEqual(parseExampleText('Input: nums = [1,2], target = 3\nOutput: [0,1]\nExplanation: because'), { input: 'nums = [1,2], target = 3', output: '[0,1]', explanation: 'because' });
  assert.deepEqual(parseExampleText('Input: s = "a"\nOutput: 1'), { input: 's = "a"', output: '1', explanation: '' });
  assert.deepEqual(parseExampleText('nothing'), { input: '', output: '', explanation: '' });
});

test('Integer coercion for score payloads follows Jackson', () => {
  assert.equal(toInteger(85), 85);
  assert.equal(toInteger('85'), 85);
  assert.equal(toInteger(85.9), 85);
  assert.equal(toInteger(null), null);
  assert.throws(() => toInteger('abc'), /JSON parse error/);
  assert.throws(() => toInteger({}), /JSON parse error/);
});

test('gemini JSON parser: fences, prose around JSON, errors map to 502', () => {
  assert.deepEqual(geminiParser.parse('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(geminiParser.parse('Sure! Here you go: {"a":[1,2]} hope it helps'), { a: [1, 2] });
  assert.deepEqual(geminiParser.parse('[1,2]'), [1, 2]);
  for (const bad of ['', '   ', 'no json', '{"a":', '{"a":1,}']) {
    assert.throws(() => geminiParser.parse(bad), (e) => e.status === 502, JSON.stringify(bad));
  }
});
