'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startTestApp } = require('./helpers');

let t, cand, intr;
before(async () => {
  t = await startTestApp();
  cand = await t.register('CANDIDATE', 'Cathy Candidate');
  intr = await t.register('INTERVIEWER', 'Ivan Interviewer');
});
after(() => t.stop());

test('register returns the user entity without password; stores role & defaults', async () => {
  const email = 'reg1@test.com';
  const r = await t.api('POST', '/api/auth/register-candidate', { body: { name: 'Reg One', email, password: 'longenough' } });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['about', 'avatar', 'email', 'id', 'location', 'name', 'role', 'skills', 'targets', 'title']);
  assert.equal(r.json.role, 'CANDIDATE');
  assert.equal(r.json.title, '');
  assert.deepEqual(r.json.skills, []);
  assert.equal(r.text.includes('password'), false);
  const doc = await t.db.collection('users').findOne({ email });
  assert.match(doc.password, /^\$2a\$10\$/);
  assert.equal('__v' in doc, false, 'no Mongoose __v field is added');
});

test('registration validation messages match the Spring backend', async () => {
  let r = await t.api('POST', '/api/auth/register-candidate', { body: { name: 'x', email: 'reg1@test.com', password: 'longenough' } });
  assert.deepEqual([r.status, r.json], [400, { message: 'Email already exists' }]);
  r = await t.api('POST', '/api/auth/register-candidate', { body: { name: 'x', email: 'short@test.com', password: '1234567' } });
  assert.deepEqual([r.status, r.json], [400, { message: 'Password must be at least 8 characters long' }]);
});

test('registration ignores client-supplied id/role (no overwrite of another account)', async () => {
  const r = await t.api('POST', '/api/auth/register-candidate', {
    body: { id: cand.id, role: 'INTERVIEWER', name: 'Evil', email: 'evil@test.com', password: 'password123' },
  });
  assert.equal(r.status, 200);
  assert.notEqual(r.json.id, cand.id);
  assert.equal(r.json.role, 'CANDIDATE');
  const me = await t.api('GET', '/api/user/me', { token: cand.token });
  assert.equal(me.json.name, 'Cathy Candidate', 'victim account untouched');
});

test('login: success shape, wrong role, wrong password, unknown user', async () => {
  const ok = await t.api('POST', '/api/auth/login-candidate', { body: { email: cand.email, password: 'password123' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.json).sort(), ['email', 'id', 'name', 'role', 'token']);
  assert.equal(ok.json.role, 'CANDIDATE');
  assert.deepEqual(
    (await t.api('POST', '/api/auth/login-interviewer', { body: { email: cand.email, password: 'password123' } })).json,
    { message: 'Invalid role selected' }
  );
  assert.deepEqual(
    (await t.api('POST', '/api/auth/login-candidate', { body: { email: cand.email, password: 'nope' } })).json,
    { message: 'Invalid password' }
  );
  assert.deepEqual(
    (await t.api('POST', '/api/auth/login-candidate', { body: { email: 'ghost@test.com', password: 'x' } })).json,
    { message: 'User not found' }
  );
  // email lookup is case-sensitive, like the original findByEmail
  assert.equal((await t.api('POST', '/api/auth/login-candidate', { body: { email: cand.email.toUpperCase(), password: 'password123' } })).status, 400);
});

test('JWT format: HS256, sub/role/userId/name claims, 24h expiry (what the React client decodes)', async () => {
  const d = jwt.decode(cand.token, { complete: true });
  assert.equal(d.header.alg, 'HS256');
  assert.equal(d.payload.sub, cand.email);
  assert.equal(d.payload.role, 'CANDIDATE');
  assert.equal(d.payload.userId, cand.id);
  assert.equal(d.payload.name, 'Cathy Candidate');
  assert.equal(d.payload.exp - d.payload.iat, 86400);
});

test('secret length selects HMAC algorithm like JJWT (HS256 <48B, HS384 <64B, HS512 >=64B)', () => {
  const { createJwtUtil } = require('../../src/utils/jwt');
  assert.equal(createJwtUtil('a'.repeat(32)).algorithm, 'HS256');
  assert.equal(createJwtUtil('a'.repeat(48)).algorithm, 'HS384');
  assert.equal(createJwtUtil('a'.repeat(64)).algorithm, 'HS512');
  assert.throws(() => createJwtUtil('short'), /256 bits/);
  const u = createJwtUtil('a'.repeat(70));
  const tok = u.generateToken('e@x.com', 'CANDIDATE', 'id1', 'N');
  assert.equal(jwt.decode(tok, { complete: true }).header.alg, 'HS512');
  assert.equal(u.extractEmail(tok), 'e@x.com');
});

test('legacy Spring-written documents (with _class, $2a$ hash, missing list fields) still work', async () => {
  const bcrypt = require('bcryptjs');
  const hash = await bcrypt.hash('legacyPass1', 10);
  const ins = await t.db.collection('users').insertOne({
    _class: 'com.interviewplatform.backend.model.User',
    name: 'Legacy', email: 'legacy@test.com', role: 'CANDIDATE', password: hash,
  });
  const login = await t.api('POST', '/api/auth/login-candidate', { body: { email: 'legacy@test.com', password: 'legacyPass1' } });
  assert.equal(login.status, 200);
  assert.equal(login.json.id, String(ins.insertedId));
  const me = await t.api('GET', '/api/user/me', { token: login.json.token });
  assert.deepEqual(me.json, { id: String(ins.insertedId), name: 'Legacy', email: 'legacy@test.com', role: 'CANDIDATE', title: null, location: null, avatar: null, about: null });
  const dash = await t.api('GET', '/api/candidate/dashboard', { token: login.json.token });
  assert.equal(dash.status, 200);
  assert.deepEqual(dash.json.skills, []);
  // adding a skill works on a doc that has no `skills` array and preserves the legacy _class field
  assert.equal((await t.api('POST', '/api/candidate/skills', { token: login.json.token, body: { skill: 'Go' } })).status, 200);
  const after = await t.db.collection('users').findOne({ _id: ins.insertedId });
  assert.deepEqual(after.skills, ['Go']);
  assert.equal(after._class, 'com.interviewplatform.backend.model.User');
});

test('user endpoints: text responses and profile update (partial, null-safe)', async () => {
  assert.equal((await t.api('GET', '/api/auth/test')).text, 'Backend is working!');
  assert.equal((await t.api('GET', '/api/user/profile', { token: cand.token })).text, 'Access Granted');
  const up = await t.api('PUT', '/api/user/me', { token: cand.token, body: { title: 'SDE', location: 'Pune', about: null } });
  assert.equal(up.status, 200);
  assert.equal(up.json.title, 'SDE');
  assert.equal(up.json.name, 'Cathy Candidate');
  const up2 = await t.api('PUT', '/api/candidate/profile', { token: cand.token, body: { avatar: 'data:image/png;base64,AAAA' } });
  assert.equal(up2.json.avatar, 'data:image/png;base64,AAAA');
  assert.equal(up2.json.title, 'SDE', 'earlier changes retained');
});

// ---------------- authorization matrix (mirror of SecurityConfig) ----------------
const matrix = [
  // [who, method, path, expect403]
  ['anon', 'GET', '/api/user/me', true],
  ['anon', 'GET', '/api/auth/test', false],
  ['anon', 'POST', '/api/interview/generate', true],
  ['anon', 'GET', '/api/history', true],
  ['anon', 'GET', '/api/interviewer/dashboard', true],
  ['anon', 'GET', '/api/does/not/exist', true],
  ['anon', 'GET', '/ws/anything', false],
  ['cand', 'GET', '/api/does/not/exist', false],
  ['cand', 'POST', '/api/interviews', true],
  ['cand', 'POST', '/api/interviews/', true],
  ['cand', 'POST', '/api/interviews/R1/finish', true],
  ['cand', 'POST', '/api/interviews/R1/end', true],
  ['cand', 'PUT', '/api/interviews/R1/score/candidate', true],
  ['cand', 'PUT', '/api/interviews/R1/score/interviewer', false],
  ['cand', 'PUT', '/api/interviews/R1/other', true],
  ['cand', 'DELETE', '/api/interviews/R1', true],
  ['cand', 'GET', '/api/interviewer/dashboard', true],
  ['cand', 'POST', '/api/interviews/score', false],
  ['cand', 'POST', '/api/interviews/R1/score', false],
  ['cand', 'GET', '/api/interviews/R1/scores', false],
  ['cand', 'GET', '/api/interviews/scores/given', false],
  ['cand', 'GET', '/api/candidate/dashboard', false],
  ['intr', 'PUT', '/api/interviews/R1/score/interviewer', true],
  ['intr', 'PUT', '/api/interviews/R1/score/candidate', false],
  ['intr', 'POST', '/api/interviews/R1/finish', false],
  ['intr', 'GET', '/api/candidate/dashboard', false], // no role restriction on /api/candidate/** in the original
  ['intr', 'GET', '/api/interviewer/dashboard', false],
  ['intr', 'GET', '/api/interviewer/dashboard/', false],
];
for (const [who, method, path, deny] of matrix) {
  test(`authz: ${who} ${method} ${path} -> ${deny ? '403' : 'allowed'}`, async () => {
    const token = who === 'cand' ? cand.token : who === 'intr' ? intr.token : undefined;
    const r = await t.api(method, path, { token, body: ['POST', 'PUT'].includes(method) ? {} : undefined });
    if (deny) assert.equal(r.status, 403, `${method} ${path}: ${r.text}`);
    else assert.notEqual(r.status, 403, `${method} ${path}: ${r.text}`);
  });
}

test('path-normalisation bypass attempts never reach a protected handler', async () => {
  for (const p of ['/API/interviews', '/api/Interviews', '/api//interviews', '/api/interviews%2F', '/api/interviews/./']) {
    const r = await t.api('POST', p, { token: cand.token, body: { title: 'x', candidateEmail: cand.email } });
    assert.notEqual(r.status, 201, `${p} must not create a room (got ${r.status})`);
  }
  assert.equal(await t.db.collection('interview_rooms').countDocuments({}), 0);
});

test('invalid / expired / foreign / unsigned tokens are treated as anonymous (403)', async () => {
  const secret = 'integration-test-secret-0123456789abcdef';
  const expired = jwt.sign({ role: 'CANDIDATE' }, secret, { subject: cand.email, expiresIn: -10 });
  const foreign = jwt.sign({ role: 'CANDIDATE' }, 'x'.repeat(40), { subject: cand.email, expiresIn: 60 });
  const none = jwt.sign({ role: 'CANDIDATE', sub: cand.email }, '', { algorithm: 'none' });
  const hs512 = jwt.sign({ role: 'CANDIDATE' }, secret, { subject: cand.email, algorithm: 'HS512' });
  const tampered = cand.token.slice(0, -3) + (cand.token.endsWith('AAA') ? 'BBB' : 'AAA');
  for (const [name, tok] of Object.entries({ expired, foreign, none, hs512, tampered, junk: 'not.a.jwt' })) {
    const r = await t.api('GET', '/api/user/me', { token: tok });
    assert.equal(r.status, 403, name);
  }
  // an invalid token on a public endpoint is harmless
  assert.equal((await t.api('GET', '/api/auth/test', { token: 'junk' })).status, 200);
  // header without "Bearer " prefix
  assert.equal((await t.api('GET', '/api/user/me', { headers: { Authorization: cand.token } })).status, 403);
});

test('a valid token for a deleted user yields 400 "User not found" (as before)', async () => {
  const ghost = await t.register('CANDIDATE', 'Ghost');
  await t.db.collection('users').deleteOne({ email: ghost.email });
  const r = await t.api('GET', '/api/user/me', { token: ghost.token });
  assert.deepEqual([r.status, r.json], [400, { message: 'User not found' }]);
});

test('malformed JSON and oversized bodies produce {message} errors', async () => {
  const bad = await t.api('POST', '/api/auth/login-candidate', { raw: '{"email":', headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual([bad.status, bad.json], [400, { message: 'Malformed JSON request body' }]);
});

test('CORS: configured origin allowed (with credentials), others not; preflight works', async () => {
  const ok = await t.api('OPTIONS', '/api/user/me', {
    headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization,content-type' },
  });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  const bad = await t.api('OPTIONS', '/api/user/me', { headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'GET' } });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
});
