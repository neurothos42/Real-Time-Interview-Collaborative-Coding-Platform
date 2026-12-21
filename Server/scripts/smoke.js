#!/usr/bin/env node
'use strict';
/**
 * npm run smoke -- [--url http://localhost:8080] [--run-code] [--cleanup]
 *
 * End-to-end check of a RUNNING backend using the same libraries as the React app (REST + STOMP over
 * WebSocket). It registers throw-away users (smoke.*@example.test), walks through a complete interview and
 * prints a checklist.
 *
 *   --run-code   also executes code through your compiler provider (uses 1 run of your quota)
 *   --cleanup    afterwards delete everything the test created (needs MONGODB_URI, e.g. from .env)
 *
 * Point it only at a TEST copy of your database unless you pass --cleanup.
 */
const { Client } = require('@stomp/stompjs');
const WebSocket = require('ws');
const { config } = require('../src/config/env');

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);

const BASE = (opt('--url', `http://localhost:${config.port}`)).replace(/\/+$/, '');
const API = `${BASE}/api`;
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';
const ORIGIN = config.corsAllowedOrigins[0];
const stamp = Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const created = { emails: [], roomIds: [] };

async function check(name, fn) {
  try {
    const detail = await fn();
    passed++;
    console.log(`  \u2705 ${name}${detail ? '  \u2014 ' + detail : ''}`);
  } catch (e) {
    failed++;
    console.log(`  \u274c ${name}\n     \u2192 ${e.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
async function waitFor(fn, what, timeout = 5000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

async function http(method, path, { token, body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), Origin: ORIGIN },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { /* plain text */ }
  return { status: res.status, json, text };
}

function stompClient(token) {
  const inbox = {};
  const errors = [];
  const client = new Client({
    webSocketFactory: () => new WebSocket(WS_URL, ['v12.stomp', 'v11.stomp', 'v10.stomp'], { headers: { Origin: ORIGIN } }),
    connectHeaders: { Authorization: `Bearer ${token}` },
    reconnectDelay: 0,
  });
  client.onStompError = (f) => errors.push(f.headers.message);
  const h = {
    client, inbox, errors,
    connect: () => new Promise((resolve, reject) => {
      client.onConnect = () => resolve(h);
      client.onWebSocketError = () => reject(new Error(`cannot open ${WS_URL} (is the server running? is the Origin ${ORIGIN} in CORS_ALLOWED_ORIGINS?)`));
      const prev = client.onStompError;
      client.onStompError = (f) => { prev(f); reject(new Error(`STOMP error: ${f.headers.message}`)); };
      client.activate();
    }),
    sub(dest) { inbox[dest] = []; client.subscribe(dest, (m) => inbox[dest].push(JSON.parse(m.body))); },
    send(dest, body) { client.publish({ destination: dest, body: body === undefined ? '' : JSON.stringify(body) }); },
    close: () => client.deactivate().catch(() => {}),
  };
  return h;
}

async function register(role, name, tag = role.toLowerCase()) {
  const email = `smoke.${stamp}.${tag}@example.test`;
  created.emails.push(email);
  const reg = await http('POST', `/auth/register-${role.toLowerCase()}`, { body: { name, email, password: 'SmokeTest#123' } });
  assert(reg.status === 200, `register ${role}: HTTP ${reg.status} ${reg.text}`);
  const login = await http('POST', `/auth/login-${role.toLowerCase()}`, { body: { email, password: 'SmokeTest#123' } });
  assert(login.status === 200 && login.json.token, `login ${role}: HTTP ${login.status} ${login.text}`);
  return { ...login.json, email, name };
}

(async () => {
  console.log(`Smoke test against ${BASE}  (WebSocket ${WS_URL}, Origin ${ORIGIN})\n`);
  let cand, intr, outsider, room, C, I;

  console.log('Basics');
  await check('server reachable', async () => {
    const r = await http('GET', '/auth/test');
    assert(r.status === 200 && /working/.test(r.text), `HTTP ${r.status}`);
  });
  if (failed) return finish();

  console.log('\nRegistration & login');
  await check('register + login a candidate', async () => (cand = await register('CANDIDATE', 'Smoke Candidate'), `id ${cand.id}`));
  await check('register + login an interviewer', async () => (intr = await register('INTERVIEWER', 'Smoke Interviewer'), `id ${intr.id}`));
  await check('register + login a third (uninvolved) user', async () => {
    outsider = await register('CANDIDATE', 'Smoke Outsider', 'outsider');
  });
  if (!cand || !intr || !outsider) return finish();
  await check('duplicate e-mail is rejected (400)', async () => {
    const r = await http('POST', '/auth/register-candidate', { body: { name: 'x', email: cand.email, password: 'SmokeTest#123' } });
    assert(r.status === 400 && r.json.message === 'Email already exists', `got ${r.status} ${r.text}`);
  });
  await check('wrong password is rejected (400)', async () => {
    const r = await http('POST', '/auth/login-candidate', { body: { email: cand.email, password: 'nope' } });
    assert(r.status === 400 && r.json.message === 'Invalid password', `got ${r.status} ${r.text}`);
  });
  await check('role mismatch is rejected', async () => {
    const r = await http('POST', '/auth/login-interviewer', { body: { email: cand.email, password: 'SmokeTest#123' } });
    assert(r.status === 400 && r.json.message === 'Invalid role selected', `got ${r.status} ${r.text}`);
  });
  await check('protected endpoint: anonymous 403, with token 200', async () => {
    assert((await http('GET', '/user/me')).status === 403, 'anonymous should be 403');
    const me = await http('GET', '/user/me', { token: cand.token });
    assert(me.status === 200 && me.json.email === cand.email, `got ${me.status}`);
  });
  await check('role guard: candidate cannot create interviews (403)', async () => {
    const r = await http('POST', '/interviews', { token: cand.token, body: { title: 'x', candidateEmail: cand.email } });
    assert(r.status === 403, `got ${r.status}`);
  });

  console.log('\nData from your existing database');
  await check('practice questions are available', async () => {
    const r = await http('GET', '/candidate/practice/questions', { token: cand.token });
    assert(r.status === 200 && r.json.length > 0, `got ${r.status} with ${r.json && r.json.length} questions`);
    return `${r.json.length} questions`;
  });
  await check('candidate dashboard loads', async () => {
    const r = await http('GET', '/candidate/dashboard', { token: cand.token });
    assert(r.status === 200 && r.json.stats, `got ${r.status}`);
  });

  console.log('\nInterview room lifecycle');
  await check('interviewer creates a room for the candidate (201)', async () => {
    const r = await http('POST', '/interviews', { token: intr.token, body: { title: 'Smoke interview', targetRole: 'Engineer', interviewType: 'Technical', candidateEmail: cand.email } });
    assert(r.status === 201, `got ${r.status} ${r.text}`);
    room = r.json;
    created.roomIds.push(room.roomId);
    return room.roomId;
  });
  if (!room) return finish();
  await check('candidate sees the room and the "Interview Scheduled" notification', async () => {
    const cur = await http('GET', '/interviews/current', { token: cand.token });
    assert(cur.json.some((r) => r.roomId === room.roomId), 'room missing in /interviews/current');
    const n = await http('GET', '/notifications', { token: cand.token });
    assert(n.json.some((x) => x.type === 'INTERVIEW_SCHEDULED'), 'no INTERVIEW_SCHEDULED notification');
  });
  await check('interviewer starts, candidate joins', async () => {
    assert((await http('POST', `/interviews/${room.roomId}/start`, { token: intr.token })).status === 200, 'start failed');
    assert((await http('POST', `/interviews/${room.roomId}/join`, { token: cand.token })).status === 200, 'join failed');
  });

  console.log('\nReal-time (STOMP over WebSocket)');
  const T = (k) => `/topic/interview/${room.roomId}/${k}`;
  await check('both users connect with their JWT', async () => {
    C = await stompClient(cand.token).connect();
    I = await stompClient(intr.token).connect();
  });
  if (!C || !I) return finish();
  await check('connection without a token is refused', async () => {
    const bad = new Client({ webSocketFactory: () => new WebSocket(WS_URL, ['v12.stomp'], { headers: { Origin: ORIGIN } }), reconnectDelay: 0 });
    const msg = await new Promise((res) => { bad.onStompError = (f) => res(f.headers.message); bad.onWebSocketError = () => res('socket error'); bad.activate(); });
    await bad.deactivate().catch(() => {});
    assert(/Missing Authorization/.test(msg), `got "${msg}"`);
  });
  for (const h of [C, I]) for (const k of ['presence', 'chat', 'code', 'signal', 'whiteboard', 'events']) h.sub(T(k));
  I.sub(`/topic/notifications/${intr.id}`);
  C.sub(`/topic/notifications/${cand.id}`);
  await sleep(300);

  await check('SECURITY: an uninvolved user cannot listen to the room', async () => {
    const O = stompClient(outsider.token);
    await O.connect();
    O.sub(T('chat'));
    await waitFor(() => O.errors.length, 'a refusal', 3000);
    assert(/not permitted/.test(O.errors[0]), `got "${O.errors[0]}"`);
    await O.close();
  });
  await check("SECURITY: a user cannot listen to someone else's notifications", async () => {
    const O = stompClient(outsider.token);
    await O.connect();
    O.sub(`/topic/notifications/${cand.id}`);
    await waitFor(() => O.errors.length, 'a refusal', 3000);
    await O.close();
  });

  await check('presence: candidate join is seen by the interviewer (+ push notification)', async () => {
    C.send(`/app/interview/${room.roomId}/join`);
    const p = await waitFor(() => I.inbox[T('presence')].find((m) => m.event === 'JOINED' && m.userId === cand.id), 'JOINED presence');
    assert(p.name === 'Smoke Candidate', 'wrong name in presence');
    const n = await waitFor(() => I.inbox[`/topic/notifications/${intr.id}`].find((m) => m.type === 'CANDIDATE_JOINED'), 'CANDIDATE_JOINED notification');
    assert(n.read === false, 'notification should be unread');
  });
  await check('chat: both directions, sender stamped by the server', async () => {
    C.send(`/app/interview/${room.roomId}/chat`, { text: 'hello interviewer', senderName: 'SPOOFED' });
    const a = await waitFor(() => I.inbox[T('chat')].find((m) => m.text === 'hello interviewer'), 'candidate chat');
    assert(a.senderName === 'Smoke Candidate' && a.senderRole === 'CANDIDATE', `sender was "${a.senderName}"/${a.senderRole}`);
    I.send(`/app/interview/${room.roomId}/chat`, { text: 'hello candidate' });
    await waitFor(() => C.inbox[T('chat')].find((m) => m.text === 'hello candidate'), 'interviewer chat');
  });
  await check('code sync: relayed, normalised and persisted', async () => {
    I.send(`/app/interview/${room.roomId}/code`, { code: 'print("sync")', language: 'python3', cursorPosition: 3 });
    const m = await waitFor(() => C.inbox[T('code')].find((x) => x.code === 'print("sync")'), 'code message');
    assert(m.language === 'Python', `language was ${m.language}`);
    const snap = await http('GET', `/interviews/${room.roomId}/code`, { token: cand.token });
    assert(snap.json.currentCode === 'print("sync")' && snap.json.language === 'Python', 'snapshot not persisted');
  });
  await check('WebRTC signalling and whiteboard are relayed', async () => {
    I.send(`/app/interview/${room.roomId}/signal`, { type: 'OFFER', sdp: 'v=0' });
    await waitFor(() => C.inbox[T('signal')].find((m) => m.type === 'OFFER'), 'signal OFFER');
    C.send(`/app/interview/${room.roomId}/whiteboard`, { type: 'STROKE', tool: 'pen', color: '#000', size: 2, points: [{ x: 1, y: 2 }] });
    await waitFor(() => I.inbox[T('whiteboard')].find((m) => m.type === 'STROKE'), 'whiteboard stroke');
  });

  console.log('\nCode execution');
  if (flag('--run-code')) {
    await check('run code inside the room through your compiler provider', async () => {
      const r = await http('POST', `/interviews/${room.roomId}/run`, { token: cand.token, body: { language: 'python', code: 'print("smoke-ok")' } });
      assert(r.status === 200, `HTTP ${r.status} ${r.text}`);
      assert(r.json.status !== 'ERROR', `compiler error: ${r.json.error}  (run: npm run check:providers)`);
      assert(/smoke-ok/.test(r.json.output || ''), `unexpected output ${JSON.stringify(r.json)}`);
      return `status=${r.json.status}, ${r.json.executionTime}s`;
    });
  } else {
    console.log('  \u23ed  skipped (add --run-code to test your compiler provider; or run: npm run check:providers)');
  }

  console.log('\nFinishing & scoring');
  await check('finishing the interview broadcasts INTERVIEW_COMPLETED to the candidate', async () => {
    assert((await http('POST', `/interviews/${room.roomId}/finish`, { token: intr.token })).status === 200, 'finish failed');
    await waitFor(() => C.inbox[T('events')].find((m) => m.event === 'INTERVIEW_COMPLETED'), 'INTERVIEW_COMPLETED event');
  });
  await check('both sides submit scores; duplicates are refused (409)', async () => {
    assert((await http('POST', '/interviews/score', { token: intr.token, body: { interviewId: room.roomId, score: 88 } })).status === 201, 'interviewer score failed');
    assert((await http('POST', `/interviews/${room.roomId}/score`, { token: cand.token, body: { score: 77 } })).status === 201, 'candidate score failed');
    assert((await http('POST', '/interviews/score', { token: intr.token, body: { interviewId: room.roomId, score: 90 } })).status === 409, 'duplicate not refused');
    const s = await http('GET', `/interviews/${room.roomId}/scores`, { token: cand.token });
    assert(s.json.candidateScore === 88 && s.json.interviewerScore === 77, `scores ${JSON.stringify(s.json)}`);
  });
  await check('interviewer dashboard and history reflect the interview', async () => {
    const d = await http('GET', '/interviewer/dashboard', { token: intr.token });
    assert(d.status === 200 && d.json.interviewsConducted >= 1, `got ${d.status}`);
    const h = await http('GET', '/interviews/history', { token: cand.token });
    assert(h.json.some((r) => r.roomId === room.roomId), 'room missing from history');
  });

  await C.close();
  await I.close();
  await finish();
})().catch((e) => {
  console.log(`\nUnexpected error: ${e.stack || e.message}`);
  failed++;
  finish();
});

async function finish() {
  if (flag('--cleanup')) {
    try {
      const mongoose = require('mongoose');
      const { User, InterviewRoom, InterviewScore, Notification } = require('../src/models');
      await mongoose.connect(config.mongodbUri);
      const users = await User.find({ email: { $in: created.emails } }, { _id: 1 }).lean();
      const ids = users.map((u) => String(u._id));
      await Notification.deleteMany({ $or: [{ recipientUserId: { $in: ids } }, { roomId: { $in: created.roomIds } }] });
      await InterviewScore.deleteMany({ roomId: { $in: created.roomIds } });
      await InterviewRoom.deleteMany({ roomId: { $in: created.roomIds } });
      await User.deleteMany({ email: { $in: created.emails } });
      await mongoose.disconnect();
      console.log(`\n\u{1F9F9} cleaned up ${ids.length} test users, ${created.roomIds.length} room(s) and related records`);
    } catch (e) {
      console.log(`\ncleanup failed: ${e.message} (set MONGODB_URI, or delete users like smoke.*@example.test manually)`);
    }
  } else if (created.emails.length) {
    console.log('\n\u2139\ufe0f  test data left in the database: users smoke.' + stamp + '.*@example.test (re-run with --cleanup to remove)');
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
