'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('@stomp/stompjs');
const WebSocket = require('ws');
const { startTestApp } = require('./helpers');
const broker = require('../../src/websocket/broker');

let t, cand, cand2, intr, roomId, roomDbId;
const opened = [];

before(async () => {
  t = await startTestApp();
  cand = await t.register('CANDIDATE', 'Cathy Candidate');
  cand2 = await t.register('CANDIDATE', 'Outsider Olive');
  intr = await t.register('INTERVIEWER', 'Ivan Interviewer');
  const r = await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'RT', candidateEmail: cand.email } });
  roomId = r.json.roomId;
  roomDbId = r.json.id;
  await t.api('POST', `/api/interviews/${roomId}/start`, { token: intr.token });
});
after(async () => {
  await Promise.all(opened.map((c) => c.deactivate().catch(() => {})));
  await t.stop();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout waiting for condition');
    await sleep(15);
  }
}

/** Connects a real stompjs client exactly like the React app does. */
function connect(token, { headers } = {}) {
  return new Promise((resolve, reject) => {
    const inbox = {};
    const client = new Client({
      brokerURL: t.wsUrl,
      connectHeaders: token ? { Authorization: `Bearer ${token}`, ...headers } : { ...headers },
      reconnectDelay: 0,
      heartbeatIncoming: 10000,
      heartbeatOutgoing: 10000,
    });
    const handle = {
      client,
      inbox,
      sub(dest) {
        inbox[dest] = [];
        return client.subscribe(dest, (m) => inbox[dest].push({ body: JSON.parse(m.body), headers: m.headers }));
      },
      send(dest, body) {
        client.publish({ destination: dest, body: typeof body === 'string' ? body : JSON.stringify(body) });
      },
    };
    client.onConnect = (frame) => {
      handle.connected = frame;
      resolve(handle);
    };
    client.onStompError = (frame) => resolve({ ...handle, error: frame });
    client.onWebSocketError = (e) => reject(e);
    opened.push(client);
    client.activate();
  });
}

const topics = (id) => ({
  presence: `/topic/interview/${id}/presence`,
  chat: `/topic/interview/${id}/chat`,
  code: `/topic/interview/${id}/code`,
  signal: `/topic/interview/${id}/signal`,
  whiteboard: `/topic/interview/${id}/whiteboard`,
  events: `/topic/interview/${id}/events`,
});

test('CONNECT without/with bad token is rejected with the original messages', async () => {
  const none = await connect(null);
  assert.equal(none.error.headers.message, 'Missing Authorization token');
  assert.equal(none.error.command, 'ERROR');
  const bad = await connect('garbage.token.value');
  assert.equal(bad.error.headers.message, 'Invalid or expired token');
  const jwt = require('jsonwebtoken');
  const expired = jwt.sign({ role: 'CANDIDATE' }, 'integration-test-secret-0123456789abcdef', { subject: cand.email, expiresIn: -5 });
  assert.equal((await connect(expired)).error.headers.message, 'Invalid or expired token');
});

test('CONNECT with a valid token: STOMP 1.2, user-name header, heart-beats negotiated', async () => {
  const c = await connect(cand.token);
  assert.equal(c.error, undefined);
  assert.equal(c.connected.headers.version, '1.2');
  assert.equal(c.connected.headers['user-name'], cand.email);
  assert.equal(c.connected.headers['heart-beat'], '10000,10000');
  await c.client.deactivate();
});

test('raw protocol: subprotocol negotiation, receipts, SEND before CONNECT is an error', async () => {
  const ws = new WebSocket(t.wsUrl, ['v10.stomp', 'v11.stomp', 'v12.stomp']);
  const frames = [];
  let closed = false;
  ws.on('message', (d) => frames.push(d.toString()));
  ws.on('close', () => (closed = true));
  await new Promise((r) => ws.on('open', r));
  assert.equal(ws.protocol, 'v12.stomp');
  ws.send('SEND\ndestination:/app/interview/X/chat\n\n{}\0');
  await waitFor(() => frames.length);
  assert.match(frames[0], /^ERROR\nmessage:You must first send a CONNECT frame/);
  await waitFor(() => closed); // the server closes the connection after an ERROR frame

  const ws2 = new WebSocket(t.wsUrl, ['v12.stomp']);
  const f2 = [];
  ws2.on('message', (d) => f2.push(d.toString()));
  await new Promise((r) => ws2.on('open', r));
  ws2.send(`CONNECT\naccept-version:1.2\nAuthorization:Bearer ${cand.token}\nheart-beat:0,0\n\n\0`);
  await waitFor(() => f2.find((x) => x.startsWith('CONNECTED')));
  assert.match(f2[0], /heart-beat:0,0/);
  ws2.send(`SUBSCRIBE\nid:s1\ndestination:/topic/notifications/${cand.id}\nreceipt:r-77\n\n\0`);
  await waitFor(() => f2.find((x) => x.startsWith('RECEIPT')));
  assert.match(f2.find((x) => x.startsWith('RECEIPT')), /receipt-id:r-77/);
  ws2.send('DISCONNECT\nreceipt:bye\n\n\0');
  await waitFor(() => f2.some((x) => x.includes('receipt-id:bye')));
  ws2.close();
});

test('handshake origin policy: allowed / same-origin-less / foreign', async () => {
  const attempt = (origin) =>
    new Promise((resolve) => {
      const ws = new WebSocket(t.wsUrl, ['v12.stomp'], origin ? { origin } : {});
      ws.on('open', () => { ws.close(); resolve('open'); });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
      ws.on('error', () => {});
    });
  assert.equal(await attempt('http://localhost:5173'), 'open');
  assert.equal(await attempt(undefined), 'open');
  assert.equal(await attempt('http://evil.example.com'), 403);
  // wrong path
  const status = await new Promise((resolve) => {
    const ws = new WebSocket(t.wsUrl.replace('/ws', '/nope'));
    ws.on('unexpected-response', (_q, res) => resolve(res.statusCode));
    ws.on('error', () => {});
  });
  assert.equal(status, 404);
});

let C, I, O; // candidate, interviewer, outsider handles
test('room channels: subscribe everywhere; presence JOIN/LEAVE with notifications', async () => {
  C = await connect(cand.token);
  I = await connect(intr.token);
  O = await connect(cand2.token); // authenticated but not part of the room (can still SEND; must be ignored)
  const tp = topics(roomId);
  for (const h of [C, I]) for (const d of Object.values(tp)) h.sub(d); // O is not a participant: it may not subscribe
  I.sub(`/topic/notifications/${intr.id}`);
  await sleep(100);

  C.send(`/app/interview/${roomId}/join`, '');
  const p = await waitFor(() => I.inbox[tp.presence][0]);
  assert.deepEqual(p.body, { roomId, userId: cand.id, role: 'CANDIDATE', name: 'Cathy Candidate', event: 'JOINED' });
  assert.equal(p.headers.destination, tp.presence);
  assert.equal(p.headers['content-type'], 'application/json');
  assert.ok(p.headers['message-id'] && p.headers.subscription);
  await waitFor(() => C.inbox[tp.presence][0]);

  const n = await waitFor(() => I.inbox[`/topic/notifications/${intr.id}`][0]);
  assert.equal(n.body.type, 'CANDIDATE_JOINED');
  assert.equal(n.body.message, 'Cathy Candidate has joined the interview.');
  assert.equal(n.body.read, false);
  assert.equal(n.body.recipientUserId, intr.id);

  const room = await t.db.collection('interview_rooms').findOne({ roomId });
  assert.equal(room.candidateJoinedAt instanceof Date, true);

  // outsider join is rejected silently (logged, dropped)
  O.send(`/app/interview/${roomId}/join`, '');
  I.send(`/app/interview/${roomId}/join`, '');
  const ip = await waitFor(() => I.inbox[tp.presence][1]);
  assert.equal(ip.body.userId, intr.id, 'first presence after the outsider attempt is the interviewer');
  assert.equal(I.inbox[tp.presence].some((m) => m.body.userId === cand2.id), false);
});

test('chat: relayed to subscribers, text trimmed, sender stamped by the server; invalid/foreign messages dropped', async () => {
  const tp = topics(roomId);
  O.send(`/app/interview/${roomId}/chat`, { text: 'spam from outsider' });
  C.send(`/app/interview/${roomId}/chat`, { text: '   ' });
  C.send(`/app/interview/${roomId}/chat`, 'not json at all');
  C.send(`/app/interview/${roomId}/chat`, { text: '  hello there  ', senderName: 'FAKE', senderRole: 'INTERVIEWER', senderUserId: 'spoofed' });
  const m = await waitFor(() => I.inbox[tp.chat][0]);
  assert.equal(I.inbox[tp.chat].length, 1, 'only the valid message arrived');
  assert.equal(m.body.text, 'hello there');
  assert.equal(m.body.senderName, 'Cathy Candidate');
  assert.equal(m.body.senderRole, 'CANDIDATE');
  assert.equal(m.body.senderUserId, cand.id);
  assert.equal(m.body.roomId, roomId);
  assert.match(m.body.id, /^[0-9a-f-]{36}$/);
  assert.match(m.body.timestamp, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  assert.deepEqual(Object.keys(m.body).sort(), ['id', 'roomId', 'senderName', 'senderRole', 'senderUserId', 'text', 'timestamp']);
  await waitFor(() => C.inbox[tp.chat][0]);
});

test('clients cannot inject server events by SENDing straight to /topic/**', async () => {
  const tp = topics(roomId);
  const before = I.inbox[tp.events].length;
  C.send(tp.events, { roomId, event: 'INTERVIEW_COMPLETED' });
  C.send(tp.chat, { text: 'forged' });
  C.send(`/app/interview/${roomId}/chat`, { text: 'sentinel' });
  await waitFor(() => I.inbox[tp.chat].some((m) => m.body.text === 'sentinel'));
  assert.equal(I.inbox[tp.events].length, before);
  assert.equal(I.inbox[tp.chat].some((m) => m.body.text === 'forged'), false);
});

test('code sync: normalised language, snapshot persisted, cursor relayed, null-safe', async () => {
  const tp = topics(roomId);
  I.send(`/app/interview/${roomId}/code`, { code: 'print(1)', language: 'python3', cursorPosition: 5 });
  const m = await waitFor(() => C.inbox[tp.code][0]);
  assert.deepEqual(m.body, { roomId, senderUserId: intr.id, senderRole: 'INTERVIEWER', code: 'print(1)', language: 'Python', cursorPosition: 5 });

  C.send(`/app/interview/${roomId}/code`, { code: '#include <x>', language: 'c++' });
  await waitFor(() => I.inbox[tp.code][1]);
  C.send(`/app/interview/${roomId}/code`, { code: 'class A {}', language: 'klingon' }); // unknown -> Java
  const third = await waitFor(() => I.inbox[tp.code][2]);
  assert.equal(third.body.language, 'Java');
  assert.equal(third.body.cursorPosition, null);

  const room = await t.db.collection('interview_rooms').findOne({ roomId });
  assert.equal(room.language, 'Java');
  assert.equal(room.currentCode, 'class A {}');
  assert.deepEqual(room.codes, { Python: 'print(1)', 'C++': '#include <x>', Java: 'class A {}' });
  assert.equal(room.updatedAt instanceof Date, true);

  const snap = await t.api('GET', `/api/interviews/${roomId}/code`, { token: cand.token });
  assert.equal(snap.json.currentCode, 'class A {}');
  assert.equal(snap.json['code_Python'], 'print(1)');
  assert.equal(snap.json['code_C++'], '#include <x>');

  // language-only message keeps/creates a per-language template (code == null)
  I.send(`/app/interview/${roomId}/code`, { language: 'python' });
  const sw = await waitFor(() => C.inbox[tp.code][3]);
  assert.equal(sw.body.code, null);
  assert.equal((await t.db.collection('interview_rooms').findOne({ roomId })).currentCode, 'print(1)');

  // neither code nor language -> dropped
  const n = C.inbox[tp.code].length;
  I.send(`/app/interview/${roomId}/code`, { cursorPosition: 3 });
  I.send(`/app/interview/${roomId}/code`, { code: 'tail', language: 'java' });
  await waitFor(() => C.inbox[tp.code].length === n + 1);
  assert.equal(C.inbox[tp.code].at(-1).body.code, 'tail');
});

test('code sync keeps per-client ordering under bursts and handles large payloads', async () => {
  const tp = topics(roomId);
  const start = C.inbox[tp.code].length;
  for (let i = 0; i < 60; i++) I.send(`/app/interview/${roomId}/code`, { code: `v${i}`, language: 'java' });
  await waitFor(() => C.inbox[tp.code].length >= start + 60, 8000);
  const got = C.inbox[tp.code].slice(start).map((m) => m.body.code);
  assert.deepEqual(got, Array.from({ length: 60 }, (_, i) => `v${i}`));
  assert.equal((await t.db.collection('interview_rooms').findOne({ roomId })).currentCode, 'v59');

  const big = 'x'.repeat(200 * 1024) + 'ünïcödé-日本語';
  I.send(`/app/interview/${roomId}/code`, { code: big, language: 'java' });
  const m = await waitFor(() => C.inbox[tp.code].find((x) => x.body.code === big));
  assert.equal(m.body.code.length, big.length);
  assert.equal(Number(m.headers['content-length']), Buffer.byteLength(JSON.stringify(m.body)));
});

test('WebRTC signalling: validation, type normalisation, hand raise state', async () => {
  const tp = topics(roomId);
  O.send(`/app/interview/${roomId}/signal`, { type: 'OFFER', sdp: 'evil' });
  I.send(`/app/interview/${roomId}/signal`, { type: 'bogus' });
  I.send(`/app/interview/${roomId}/signal`, { type: 'offer', sdp: 'v=0...' });
  const o = await waitFor(() => C.inbox[tp.signal][0]);
  assert.deepEqual(o.body, { roomId, senderUserId: intr.id, senderRole: 'INTERVIEWER', type: 'OFFER', sdp: 'v=0...', candidate: null, sdpMid: null, sdpMLineIndex: null, raised: null });
  C.send(`/app/interview/${roomId}/signal`, { type: 'ICE_CANDIDATE', candidate: '{"c":1}', sdpMid: '0', sdpMLineIndex: 0 });
  const ice = await waitFor(() => I.inbox[tp.signal].find((m) => m.body.type === 'ICE_CANDIDATE'));
  assert.deepEqual([ice.body.candidate, ice.body.sdpMid, ice.body.sdpMLineIndex], ['{"c":1}', '0', 0]);
  C.send(`/app/interview/${roomId}/signal`, { type: 'RAISE_HAND', raised: false });
  C.send(`/app/interview/${roomId}/signal`, { type: 'LOWER_HAND', raised: true });
  C.send(`/app/interview/${roomId}/signal`, { type: 'HAND_STATE', raised: true });
  await waitFor(() => I.inbox[tp.signal].filter((m) => /HAND/.test(m.body.type)).length === 3);
  assert.deepEqual(I.inbox[tp.signal].filter((m) => /HAND/.test(m.body.type)).map((m) => [m.body.type, m.body.raised]), [['RAISE_HAND', true], ['LOWER_HAND', false], ['HAND_STATE', true]]);
  assert.equal(C.inbox[tp.signal].some((m) => m.body.sdp === 'evil'), false);
});

test('whiteboard: allowed op types, uppercase normalisation, generated ids, points relayed', async () => {
  const tp = topics(roomId);
  C.send(`/app/interview/${roomId}/whiteboard`, { type: 'draw' });
  C.send(`/app/interview/${roomId}/whiteboard`, { type: '' });
  C.send(`/app/interview/${roomId}/whiteboard`, { type: 'stroke', tool: 'pen', color: '#f00', size: 3, points: [{ x: 1.5, y: 2 }, { x: 3, y: 4.25 }] });
  const s = await waitFor(() => I.inbox[tp.whiteboard][0]);
  assert.equal(I.inbox[tp.whiteboard].length, 1);
  assert.equal(s.body.type, 'STROKE');
  assert.match(s.body.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(s.body.points, [{ x: 1.5, y: 2 }, { x: 3, y: 4.25 }]);
  assert.deepEqual([s.body.tool, s.body.color, s.body.size, s.body.senderRole, s.body.startX], ['pen', '#f00', 3, 'CANDIDATE', null]);
  I.send(`/app/interview/${roomId}/whiteboard`, { id: '  keep-me ', type: 'SHAPE', tool: 'rect', startX: 1, startY: 2, endX: 3.5, endY: 4 });
  const sh = await waitFor(() => C.inbox[tp.whiteboard].find((m) => m.body.type === 'SHAPE'));
  assert.deepEqual([sh.body.id, sh.body.endX, sh.body.points], ['keep-me', 3.5, null]);
  I.send(`/app/interview/${roomId}/whiteboard`, { type: 'CLEAR' });
  I.send(`/app/interview/${roomId}/whiteboard`, { type: 'undo' });
  await waitFor(() => C.inbox[tp.whiteboard].some((m) => m.body.type === 'UNDO'));
});

test('unsubscribe stops delivery; leave publishes LEFT presence', async () => {
  const tp = topics(roomId);
  const extra = [];
  const sub = C.client.subscribe(`/topic/interview/${roomId}/chat`, (m) => extra.push(m));
  await sleep(150);
  sub.unsubscribe();
  await sleep(150);
  C.send(`/app/interview/${roomId}/chat`, { text: 'after-unsubscribe' });
  await waitFor(() => I.inbox[tp.chat].some((m) => m.body.text === 'after-unsubscribe'));
  assert.equal(extra.some((m) => /after-unsubscribe/.test(m.body)), false, 'unsubscribed handler gets nothing');
  const before = broker.subscriptionCount;
  C.send(`/app/interview/${roomId}/leave`, '');
  const left = await waitFor(() => I.inbox[tp.presence].find((m) => m.body.event === 'LEFT'));
  assert.deepEqual(left.body, { roomId, userId: cand.id, role: 'CANDIDATE', name: 'Cathy Candidate', event: 'LEFT' });
  assert.ok(before > 0);
});

// ---------------- subscription authorization ----------------
/** Subscribes on a fresh connection and reports whether the server refused it. */
async function trySubscribe(token, destination, headers = {}) {
  const h = await connect(token);
  let error = null;
  h.client.onStompError = (f) => (error = f);
  h.client.subscribe(destination, () => {}, headers);
  await sleep(400);
  const result = { denied: !!error, error, stillConnected: h.client.connected };
  await h.client.deactivate().catch(() => {});
  return result;
}

test('SUBSCRIBE authorization: participants allowed on every room topic and on their own notifications', async () => {
  for (const [who, token] of [['candidate', cand.token], ['interviewer', intr.token]]) {
    for (const kind of ['chat', 'code', 'presence', 'signal', 'whiteboard', 'events']) {
      const r = await trySubscribe(token, `/topic/interview/${roomId}/${kind}`);
      assert.equal(r.denied, false, `${who} -> ${kind}`);
      assert.equal(r.stillConnected, true, `${who} -> ${kind} stays connected`);
    }
  }
  assert.equal((await trySubscribe(cand.token, `/topic/notifications/${cand.id}`)).denied, false);
  assert.equal((await trySubscribe(intr.token, `/topic/notifications/${intr.id}`)).denied, false);
});

test('SUBSCRIBE authorization: outsiders, other users\' notifications, wildcards, unknown rooms/topics are refused', async () => {
  const cases = [
    [cand2.token, `/topic/interview/${roomId}/chat`, 'non-participant -> room chat'],
    [cand2.token, `/topic/interview/${roomId}/code`, 'non-participant -> room code'],
    [cand2.token, `/topic/interview/${roomId}/signal`, 'non-participant -> room signalling'],
    [cand2.token, `/topic/interview/${roomId}/events`, 'non-participant -> room events'],
    [cand2.token, `/topic/notifications/${cand.id}`, "another user's notifications"],
    [cand.token, `/topic/notifications/${intr.id}`, "candidate -> interviewer's notifications"],
    [cand.token, '/topic/interview/*/chat', 'wildcard room'],
    [cand.token, '/topic/**', 'catch-all wildcard'],
    [cand.token, '/topic/notifications/*', 'wildcard notifications'],
    [cand.token, '/topic/interview/INT-DOESNOTEXIST/chat', 'unknown room'],
    [cand.token, `/topic/interview/${roomId}/secret`, 'unknown room topic'],
    [cand.token, '/topic/admin', 'unknown topic'],
  ];
  for (const [token, dest, label] of cases) {
    const r = await trySubscribe(token, dest);
    assert.equal(r.denied, true, label);
    assert.equal(r.error.headers.message, `Subscription to ${dest} is not permitted`, label);
  }
  // an interviewer of a DIFFERENT room cannot listen either
  const other = await t.register('INTERVIEWER', 'Other Interviewer');
  assert.equal((await trySubscribe(other.token, `/topic/interview/${roomId}/chat`)).denied, true);
});

test('SUBSCRIBE denial reports the receipt id and closes the connection (STOMP ERROR semantics)', async () => {
  const ws = new WebSocket(t.wsUrl, ['v12.stomp']);
  const frames = [];
  let closed = false;
  ws.on('message', (d) => frames.push(d.toString()));
  ws.on('close', () => (closed = true));
  await new Promise((r) => ws.on('open', r));
  ws.send(`CONNECT\naccept-version:1.2\nAuthorization:Bearer ${cand2.token}\nheart-beat:0,0\n\n\0`);
  await waitFor(() => frames.some((f) => f.startsWith('CONNECTED')));
  ws.send(`SUBSCRIBE\nid:s1\ndestination:/topic/interview/${roomId}/chat\nreceipt:r-9\n\n\0`);
  const err = await waitFor(() => frames.find((f) => f.startsWith('ERROR')));
  assert.match(err, /receipt-id:r-9/);
  assert.match(err, /message:Subscription to \/topic\/interview\/INT-[0-9A-F]+\/chat is not permitted/);
  await waitFor(() => closed);
  assert.equal(frames.some((f) => f.startsWith('RECEIPT')), false, 'no RECEIPT for a refused subscription');
});

test('an outsider who is refused never receives room traffic', async () => {
  const spy = await connect(cand2.token);
  let got = 0;
  spy.client.onStompError = () => {};
  spy.client.subscribe(`/topic/interview/${roomId}/chat`, () => got++);
  const tp = topics(roomId);
  const before = I.inbox[tp.chat].length;
  // (interview is still active at this point of the file)
  C.send(`/app/interview/${roomId}/chat`, { text: 'private message' });
  await waitFor(() => I.inbox[tp.chat].length === before + 1);
  assert.equal(got, 0);
  await spy.client.deactivate().catch(() => {});
});

test('rollback flag: with enforcement disabled the original open behaviour returns', async () => {
  const http = require('http');
  const { attachStompServer } = require('../../src/websocket/stompServer');
  const srv = http.createServer();
  const stomp = attachStompServer(srv, { jwtUtil: t.services.jwtUtil, allowedOrigins: ['http://localhost:5173'], services: t.services, enforceSubscriptionAuth: false });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${srv.address().port}/ws`;
  const client = new Client({ brokerURL: url, connectHeaders: { Authorization: `Bearer ${cand2.token}` }, reconnectDelay: 0 });
  try {
    const outcome = await new Promise((resolve) => {
      client.onConnect = () => {
        client.subscribe(`/topic/notifications/${cand.id}`, () => {}); // someone else's channel
        setTimeout(() => resolve('allowed'), 400);
      };
      client.onStompError = () => resolve('denied');
      client.activate();
    });
    assert.equal(outcome, 'allowed');
  } finally {
    await client.deactivate().catch(() => {});
    await stomp.close();
    await new Promise((r) => srv.close(r));
  }
});
test('finishing the interview broadcasts INTERVIEW_COMPLETED; afterwards room messages are ignored', async () => {
  const tp = topics(roomId);
  const f = await t.api('POST', `/api/interviews/${roomId}/finish`, { token: intr.token });
  assert.equal(f.status, 200);
  const ev = await waitFor(() => C.inbox[tp.events][0]);
  assert.equal(ev.body.event, 'INTERVIEW_COMPLETED');
  assert.equal(ev.body.status, 'COMPLETED');
  assert.equal(ev.body.roomId, roomId);
  assert.equal(ev.body.initiatorRole, 'INTERVIEWER');
  assert.equal(ev.body.initiatorId, intr.id);
  assert.equal(typeof ev.body.timestamp, 'number');
  assert.equal(ev.body.message, 'Interview has been completed by the interviewer.');
  assert.deepEqual(Object.keys(ev.body).sort(), ['event', 'initiatorId', 'initiatorRole', 'message', 'roomId', 'status', 'timestamp']);

  const n = I.inbox[tp.chat].length;
  C.send(`/app/interview/${roomId}/chat`, { text: 'after the end' });
  C.send(`/app/interview/${roomId}/leave`, ''); // leave still allowed when not active
  await waitFor(() => I.inbox[tp.presence].filter((m) => m.body.event === 'LEFT').length === 2);
  assert.equal(I.inbox[tp.chat].length, n);
});

test('notification push channel delivers REST-triggered notifications to the right user only', async () => {
  const got = [];
  const c3 = await connect(cand.token);
  c3.client.subscribe(`/topic/notifications/${cand.id}`, (m) => got.push(JSON.parse(m.body)));
  await sleep(100);
  const r = await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'Push me', candidateEmail: cand.email } });
  assert.equal(r.status, 201);
  const n = await waitFor(() => got[0]);
  assert.equal(n.type, 'INTERVIEW_SCHEDULED');
  assert.equal(n.relatedInterviewId, r.json.id);
  assert.equal(O.inbox[`/topic/notifications/${cand.id}`], undefined);
});

test('sessions are cleaned up on disconnect (no leaked subscriptions)', async () => {
  await Promise.all([C, I, O].map((h) => h.client.deactivate()));
  await waitFor(() => broker.subscriptionCount <= 1, 4000); // c3 from the previous test may still be open
  const c3sub = broker.subscriptionCount;
  assert.ok(c3sub <= 1, `subscriptions left: ${c3sub}`);
});
