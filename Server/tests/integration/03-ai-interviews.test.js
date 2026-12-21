'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');
const { createInterviewService } = require('../../src/services/interviewService');
const { createOnlineCompilerClient } = require('../../src/services/onlineCompilerClient');

let t, cand, cand2, intr, intr2;
before(async () => {
  t = await startTestApp();
  cand = await t.register('CANDIDATE', 'Cathy Candidate');
  cand2 = await t.register('CANDIDATE', 'Other Candidate');
  intr = await t.register('INTERVIEWER', 'Ivan Interviewer');
  intr2 = await t.register('INTERVIEWER', 'Second Interviewer');
});
after(() => t.stop());

const DATE_RE = /^[A-Z][a-z]{2} \d{2}, \d{4}$/;

// ============================ AI mock interview ============================
test('AI generate: validation, Gemini request shape, fenced JSON, upstream failures', async () => {
  const gen = (body, token = cand.token) => t.api('POST', '/api/interview/generate', { token, body });
  assert.equal((await t.api('POST', '/api/interview/generate', { body: { role: 'SDE' } })).status, 403);
  assert.equal((await gen({ experience: '2y', difficulty: 'EASY', questionCount: 3 })).json.message, 'role is required');
  assert.equal((await gen({ role: 'SDE', experience: '2y', difficulty: 'EASY', questionCount: 0 })).json.message, 'questionCount must be at least 1');

  const ok = await gen({ role: 'SDE', experience: '2 years', difficulty: 'EASY', questionCount: 3 });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json, { questions: ['Question 1?', 'Question 2?', 'Question 3?'] });
  const call = t.gemini.calls.at(-1);
  assert.equal(call.key, 'gk');
  assert.deepEqual(call.body.generationConfig, { temperature: 0.7, responseMimeType: 'application/json' });
  assert.match(call.prompt, /Generate exactly 3 interview questions\nfor a candidate applying for the role of "SDE" with 2 years of experience,\nat a "EASY" difficulty level\./);

  t.gemini.setMode('fenced');
  assert.equal((await gen({ role: 'SDE', experience: '2y', difficulty: 'EASY', questionCount: 2 })).json.questions.length, 2);
  t.gemini.setMode('empty');
  let r = await gen({ role: 'SDE', experience: '2y', difficulty: 'EASY', questionCount: 2 });
  assert.deepEqual([r.status, r.json], [502, { message: 'AI did not return any questions' }]);
  t.gemini.setMode('http500');
  r = await gen({ role: 'SDE', experience: '2y', difficulty: 'EASY', questionCount: 2 });
  assert.equal(r.status, 502);
  assert.match(r.json.message, /^Failed to reach Gemini API/);
  t.gemini.setMode('ok');
});

test('AI evaluate: scores coerced like Jackson asInt, persisted for the JWT user, then history', async () => {
  const body = { role: 'SDE', experience: '2 years', difficulty: 'MEDIUM', questions: ['Q one?', 'Q two?'], answers: { 1: 'my answer' } };
  assert.equal((await t.api('POST', '/api/interview/evaluate', { token: cand.token, body: { ...body, questions: [] } })).json.message, 'questions are required');
  assert.equal((await t.api('POST', '/api/interview/evaluate', { token: cand.token, body: { ...body, answers: ['a'] } })).status, 400);

  const r = await t.api('POST', '/api/interview/evaluate', { token: cand.token, body });
  assert.equal(r.status, 200);
  const ev = r.json.evaluation;
  assert.equal(typeof r.json.interviewId, 'string');
  assert.deepEqual(
    [ev.overallScore, ev.technicalScore, ev.communicationScore, ev.problemSolvingScore, ev.confidenceScore],
    [82, 77, 90, 70, 65]
  );
  assert.deepEqual(ev.strengths, ['clear', '5']);
  assert.deepEqual(ev.questionAnalysis, [{ question: 'Q1', answer: 'A1', feedback: 'good', score: 8 }]);
  assert.equal(ev.hiringRecommendation, 'Recommended');

  const prompt = t.gemini.calls.at(-1).prompt;
  assert.match(prompt, /Q1: Q one\?\nA1: my answer\n\nQ2: Q two\?\nA2: \(no answer provided\)/);

  const doc = await t.db.collection('interviews').findOne({ _id: new (require('mongoose').Types.ObjectId)(r.json.interviewId) });
  assert.equal(doc.userId, cand.id);
  assert.equal(doc.questionCount, 2);
  assert.equal(doc.createdAt instanceof Date, true);
  assert.deepEqual(doc.answers, { 1: 'my answer' });
  assert.equal('__v' in doc, false);

  // history
  const hist = await t.api('GET', '/api/history', { token: cand.token });
  assert.equal(hist.json.length, 1);
  assert.deepEqual(Object.keys(hist.json[0]).sort(), ['createdAt', 'difficulty', 'id', 'role', 'score']);
  assert.equal(hist.json[0].score, 82);
  assert.match(hist.json[0].createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
  const one = await t.api('GET', `/api/history/${r.json.interviewId}`, { token: cand.token });
  assert.equal(one.status, 200);
  assert.deepEqual(Object.keys(one.json).sort(), ['answers', 'createdAt', 'difficulty', 'evaluation', 'experience', 'id', 'questionCount', 'questions', 'role', 'userId']);
  assert.deepEqual(one.json.questions, ['Q one?', 'Q two?']);
  // other users cannot see it (404, not 403); malformed ids too
  for (const [who, id] of [[cand2, r.json.interviewId], [cand, 'zzz'], [cand, '000000000000000000000000']]) {
    const x = await t.api('GET', `/api/history/${id}`, { token: who.token });
    assert.deepEqual([x.status, x.json], [404, { message: 'Interview not found' }]);
  }
  assert.deepEqual((await t.api('GET', '/api/history', { token: cand2.token })).json, []);
});

test('dashboard reflects mock interviews: readiness, weekly improvement, sessions, chart', async () => {
  // add an older, lower-scored evaluated interview and an un-evaluated one
  const col = t.db.collection('interviews');
  const older = new Date(Date.now() - 7 * 86400000);
  await col.insertOne({ userId: cand.id, role: 'Backend', experience: '1y', difficulty: 'EASY', questionCount: 1, questions: ['q'], answers: {}, evaluation: { overallScore: 60, technicalScore: 50, communicationScore: 60, problemSolvingScore: 70, confidenceScore: 40, strengths: [], weaknesses: [], improvements: [], questionAnalysis: [], hiringRecommendation: 'Borderline' }, createdAt: older });
  await col.insertOne({ userId: cand.id, role: '', experience: '1y', difficulty: '', questionCount: 1, createdAt: new Date(Date.now() - 86400000 * 30) });

  const d = (await t.api('GET', '/api/candidate/dashboard', { token: cand.token })).json;
  assert.equal(d.user.readinessScore, 82);
  assert.equal(d.stats.weeklyImprovement, 22);
  assert.equal(d.stats.mockSessions, 3);
  assert.equal(d.totalCompletedMockInterviews, 3);
  assert.deepEqual(d.progressHistory, [{ week: 'Mock 1', score: 60 }, { week: 'Mock 2', score: 82 }]);
  assert.deepEqual(d.skillBreakdown, { confidence: 53, technical: 64, readiness: 71, problemSolving: 70, communication: 75 });
  assert.equal(d.mockSessions.length, 3);
  assert.deepEqual(d.mockSessions[0], { title: 'SDE', date: d.mockSessions[0].date, duration: 'MEDIUM', score: 82, status: 'COMPLETED' });
  assert.match(d.mockSessions[0].date, DATE_RE);
  assert.deepEqual(d.mockSessions[2], { title: 'Mock Interview', date: d.mockSessions[2].date, duration: 'Standard', score: null, status: 'IN_PROGRESS' });
  assert.deepEqual(d.lastMockResult, { title: 'SDE', date: d.lastMockResult.date, status: 'COMPLETED', score: 82 });
});

// ============================ Interview rooms ============================
let room, roomId, candNotifs;

test('create room: interviewer only; email lookup is case-insensitive; shape; scheduling notification', async () => {
  const body = { title: 'Backend Round', targetRole: 'Backend Engineer', interviewType: 'Technical', candidateEmail: '  ' + cand.email.toUpperCase() + ' ', candidateNotes: 'be nice' };
  assert.equal((await t.api('POST', '/api/interviews', { token: cand.token, body })).status, 403);
  assert.equal((await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'x' } })).json.message, 'Candidate email or candidate ID is required');
  assert.deepEqual((await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'x', candidateEmail: 'nobody@x.com' } })).json, { message: 'Candidate not found with email: nobody@x.com' });
  assert.equal((await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'x', candidateId: '000000000000000000000000' } })).json.message, 'Candidate not found');
  assert.equal((await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'x', candidateEmail: intr2.email } })).json.message, 'The selected user is not a candidate');

  const r = await t.api('POST', '/api/interviews', { token: intr.token, body });
  assert.equal(r.status, 201, r.text);
  room = r.json;
  roomId = room.roomId;
  assert.deepEqual(Object.keys(room).sort(), ['candidateEmail', 'candidateId', 'candidateJoinedAt', 'candidateNotes', 'candidateScore', 'codes', 'createdAt', 'currentCode', 'endedAt', 'id', 'interviewType', 'interviewerId', 'interviewerScore', 'language', 'observerId', 'roomId', 'startedAt', 'status', 'targetRole', 'title', 'updatedAt']);
  assert.match(roomId, /^INT-[0-9A-F]{8}$/);
  assert.equal(room.status, 'CREATED');
  assert.equal(room.candidateId, cand.id);
  assert.equal(room.candidateEmail, cand.email);
  assert.equal(room.interviewerId, intr.id);
  assert.deepEqual(room.codes, {});
  assert.match(room.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/, 'LocalDateTime format (no zone)');
  assert.equal(room.startedAt, null);

  const stored = await t.db.collection('interview_rooms').findOne({ roomId });
  assert.equal(stored.createdAt instanceof Date, true);
  assert.equal('__v' in stored, false);
  assert.equal('startedAt' in stored, false, 'unset fields are not written (like Spring Data)');

  candNotifs = (await t.api('GET', '/api/notifications', { token: cand.token })).json;
  assert.equal(candNotifs.length, 1);
  assert.equal(candNotifs[0].type, 'INTERVIEW_SCHEDULED');
  assert.equal(candNotifs[0].title, 'Interview Scheduled');
  assert.match(candNotifs[0].message, /^Your interview "Backend Round" has been scheduled for [A-Z][a-z]{2} \d{2}, \d{4} at \d{2}:\d{2} (AM|PM)\.$/);
  assert.deepEqual([candNotifs[0].roomId, candNotifs[0].read, candNotifs[0].recipientUserId], [roomId, false, cand.id]);
});

test('room access rules: participants only; current rooms; unknown room', async () => {
  assert.equal((await t.api('GET', `/api/interviews/${roomId}`, { token: cand.token })).status, 200);
  assert.equal((await t.api('GET', `/api/interviews/${roomId}`, { token: intr.token })).json.id, room.id);
  assert.equal((await t.api('GET', `/api/interviews/${roomId}`, { token: cand2.token })).status, 403);
  assert.equal((await t.api('GET', `/api/interviews/${roomId}`, { token: intr2.token })).status, 403);
  assert.deepEqual((await t.api('GET', '/api/interviews/INT-NOPE', { token: cand.token })).json, { message: 'Interview room not found' });
  assert.deepEqual((await t.api('GET', '/api/interviews/current', { token: cand.token })).json.map((r) => r.roomId), [roomId]);
  assert.deepEqual((await t.api('GET', '/api/interviews/current', { token: intr.token })).json.map((r) => r.roomId), [roomId]);
  assert.deepEqual((await t.api('GET', '/api/interviews/current', { token: cand2.token })).json, []);
  assert.deepEqual((await t.api('GET', '/api/interviews/history', { token: cand.token })).json, []);
});

test('start / join state machine and messages', async () => {
  const post = (p, token) => t.api('POST', `/api/interviews/${roomId}${p}`, { token });
  assert.deepEqual((await post('/join', cand.token)).json, { message: 'Interview is not active' });
  assert.deepEqual((await post('/start', cand.token)).status, 400);
  assert.deepEqual((await post('/start', intr2.token)).json, { message: 'You are not the interviewer of this room' });
  const started = await post('/start', intr.token);
  assert.equal(started.status, 200);
  assert.equal(started.json.status, 'ACTIVE');
  assert.match(started.json.startedAt, /^\d{4}-/);
  assert.deepEqual((await post('/start', intr.token)).json, { message: 'Interview cannot be started. Current status: ACTIVE' });
  assert.equal((await post('/join', cand.token)).json.roomId, roomId);
  assert.deepEqual((await post('/join', cand2.token)).json, { message: 'You are not the candidate assigned to this interview' });
  assert.deepEqual((await post('/join', intr.token)).json, { message: 'Only candidates can join interviews' });

  const n = (await t.api('GET', '/api/notifications', { token: cand.token })).json;
  assert.deepEqual(n.map((x) => x.type), ['INTERVIEWER_WAITING', 'INTERVIEW_SCHEDULED'], 'newest first');
});

test('code snapshot + in-room code execution (REST)', async () => {
  const snap = await t.api('GET', `/api/interviews/${roomId}/code`, { token: cand.token });
  assert.equal(snap.status, 200);
  assert.equal(snap.json.roomId, roomId);
  assert.equal(snap.json.language, 'Java');
  assert.match(snap.json.currentCode, /public class Main/);
  assert.equal((await t.api('GET', `/api/interviews/${roomId}/code`, { token: cand2.token })).status, 403);

  const run = (token, body) => t.api('POST', `/api/interviews/${roomId}/run`, { token, body });
  let r = await run(cand.token, { language: 'python', code: 'print(21*2)' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { status: 'success', output: '42\n', error: '', exitCode: 0, executionTime: '0.01', memory: '1024' });
  assert.equal(t.compiler.calls.at(-1).body.compiler, 'python-3.14');

  // helper class before the entry-point class gets reordered so `java Main.java` runs Main
  r = await run(intr.token, { language: 'Java', code: 'class Helper { static int f() { return 7; } }\npublic class Main {\n  public static void main(String[] a) { System.out.println(Helper.f()); }\n}\n' });
  assert.equal(r.json.status, 'success', JSON.stringify(r.json));
  assert.equal(r.json.output, '7\n');
  assert.match(t.compiler.calls.at(-1).body.code, /^public class Main[\s\S]*class Helper/);

  r = await run(cand.token, { language: 'c++', code: '#include <iostream>\nint main(){ std::cout << "hi"; }' });
  assert.equal(r.json.output, 'hi');
  assert.equal(t.compiler.calls.at(-1).body.compiler, 'g++-15');

  assert.equal((await run(cand.token, { language: 'ruby', code: 'x' })).json.message, 'Unsupported language: ruby');
  assert.equal((await run(cand.token, { code: 'x' })).json.message, 'Programming language is required');
  assert.equal((await run(cand.token, { language: 'java' })).json.message, 'Source code is required');
  assert.equal((await run(cand2.token, { language: 'python', code: 'x' })).status, 403);

  // compiler outage is reported inside a 200 response, not as an HTTP error
  const svc = createInterviewService({
    userService: t.services.userService,
    notificationService: t.services.notificationService,
    onlineCompilerClient: createOnlineCompilerClient({ url: 'http://127.0.0.1:1/x', apiKey: 'k', timeoutMs: 1000 }),
  });
  const out = await svc.runCode({ email: cand.email }, roomId, { language: 'python', code: 'print(1)' });
  assert.equal(out.status, 'ERROR');
  assert.match(out.error, /^Compiler service communication error: I\/O error on POST request/);
});

test('score before completion is rejected; only the room interviewer can finish', async () => {
  const early = await t.api('POST', '/api/interviews/score', { token: intr.token, body: { interviewId: roomId, score: 50 } });
  assert.deepEqual([early.status, early.json.message], [400, 'Interview must be completed before submitting evaluation']);
  assert.equal((await t.api('POST', `/api/interviews/${roomId}/finish`, { token: cand.token })).status, 403);
  const other = await t.api('POST', `/api/interviews/${roomId}/finish`, { token: intr2.token });
  assert.deepEqual([other.status, other.json.message], [403, 'You are not authorized to finish this interview']);
});

test('finish: completes, notifies both sides once, is idempotent; /end is an alias', async () => {
  const f = await t.api('POST', `/api/interviews/${roomId}/finish`, { token: intr.token });
  assert.equal(f.status, 200);
  assert.equal(f.json.status, 'COMPLETED');
  assert.match(f.json.endedAt, /^\d{4}-/);
  const again = await t.api('POST', `/api/interviews/${roomId}/end`, { token: intr.token });
  assert.equal(again.status, 200);
  assert.equal(again.json.endedAt, f.json.endedAt);

  const ct = (await t.api('GET', '/api/notifications', { token: cand.token })).json.map((x) => x.type);
  assert.deepEqual(ct.sort(), ['INTERVIEWER_WAITING', 'INTERVIEW_COMPLETED', 'INTERVIEW_SCHEDULED']);
  const it = (await t.api('GET', '/api/notifications', { token: intr.token })).json.map((x) => x.type);
  assert.deepEqual(it.sort(), ['EVALUATION_PENDING', 'INTERVIEW_COMPLETED']);
  assert.equal((await t.api('GET', '/api/interviews/history', { token: cand.token })).json.length, 1);
  assert.equal((await t.api('GET', '/api/interviews/current', { token: cand.token })).json.length, 0);
});

test('scoring: validation, duplicate protection, race safety, bidirectional results', async () => {
  const score = (token, body, p = '/api/interviews/score') => t.api('POST', p, { token, body });
  for (const bad of [101, -1, null, undefined]) {
    const r = await score(intr.token, { interviewId: roomId, score: bad });
    assert.deepEqual([r.status, r.json.message], [400, 'Score must be between 0 and 100'], String(bad));
  }
  assert.equal((await score(intr.token, { interviewId: roomId, score: 'abc' })).status, 400);
  assert.equal((await score(intr.token, { score: 5 })).json.message, 'Interview ID is required');
  assert.equal((await score(intr2.token, { interviewId: roomId, score: 50 })).status, 403);
  assert.equal((await score(cand2.token, { interviewId: roomId, score: 50 })).status, 403);

  // concurrent duplicate submissions: exactly one wins
  const results = await Promise.all(Array.from({ length: 6 }, () => score(intr.token, { interviewId: roomId, score: '85' })));
  const codes = results.map((r) => r.status).sort();
  assert.deepEqual(codes, [201, 409, 409, 409, 409, 409]);
  const created = results.find((r) => r.status === 201).json;
  assert.deepEqual(Object.keys(created).sort(), ['createdAt', 'id', 'interviewId', 'recipientRole', 'recipientUserId', 'roomId', 'score', 'scorerRole', 'scorerUserId', 'updatedAt']);
  assert.deepEqual([created.score, created.scorerRole, created.recipientRole, created.recipientUserId, created.roomId, created.interviewId], [85, 'INTERVIEWER', 'CANDIDATE', cand.id, roomId, room.id]);
  assert.equal(results.find((r) => r.status === 409).json.message, 'Score has already been submitted for this interview');
  assert.equal(await t.db.collection('interview_scores').countDocuments({}), 1);

  const c = await score(cand.token, { score: 70 }, `/api/interviews/${roomId}/score`);
  assert.equal(c.status, 201);
  assert.equal(c.json.scorerRole, 'CANDIDATE');

  const both = await t.api('GET', `/api/interviews/${roomId}/scores`, { token: cand.token });
  assert.equal(both.status, 200);
  assert.deepEqual([both.json.candidateScore, both.json.interviewerScore, both.json.roomId, both.json.interviewId], [85, 70, roomId, room.id]);
  assert.equal(both.json.scores.length, 2);
  assert.equal((await t.api('GET', `/api/interviews/${roomId}/scores`, { token: cand2.token })).status, 403);
  assert.equal((await t.api('GET', `/api/interviews/${room.id}/scores`, { token: intr.token })).status, 200, 'lookup by interview id also works');

  assert.equal((await t.api('GET', '/api/interviews/scores/given', { token: intr.token })).json.length, 1);
  assert.equal((await t.api('GET', '/api/interviews/scores/received', { token: cand.token })).json[0].score, 85);

  const types = (await t.api('GET', '/api/notifications', { token: cand.token })).json.map((x) => x.type);
  assert.ok(types.includes('INTERVIEW_SCORE_RECEIVED'));
  const itypes = (await t.api('GET', '/api/notifications', { token: intr.token })).json;
  const review = itypes.find((x) => x.type === 'CANDIDATE_REVIEW_RECEIVED');
  assert.equal(review.message, 'Cathy Candidate submitted their interview review.');
});

test('legacy PUT scoring endpoints return the updated room', async () => {
  const mk = async (name) => {
    const c = (await t.api('POST', '/api/interviews', { token: intr.token, body: { title: name, candidateEmail: cand.email } })).json;
    await t.api('POST', `/api/interviews/${c.roomId}/start`, { token: intr.token });
    await t.api('POST', `/api/interviews/${c.roomId}/finish`, { token: intr.token });
    return c.roomId;
  };
  const r1 = await mk('Legacy A');
  const up = await t.api('PUT', `/api/interviews/${r1}/score/candidate`, { token: intr.token, body: { score: 55 } });
  assert.equal(up.status, 200);
  assert.deepEqual([up.json.roomId, up.json.candidateScore], [r1, 55]);
  assert.equal((await t.api('PUT', `/api/interviews/${r1}/score/candidate`, { token: intr.token, body: { score: 55 } })).status, 409);
  const up2 = await t.api('PUT', `/api/interviews/${r1}/score/interviewer`, { token: cand.token, body: { score: 91 } });
  assert.equal(up2.json.interviewerScore, 91);
});

test('interviewer dashboard: aggregates, decisions, initials, colours, role guard', async () => {
  assert.equal((await t.api('GET', '/api/interviewer/dashboard', { token: cand.token })).status, 403);
  // one more completed+scored interview with a low score and a different candidate
  const c2 = (await t.api('POST', '/api/interviews', { token: intr.token, body: { title: 'Second', targetRole: 'QA', candidateEmail: cand2.email } })).json;
  await t.api('POST', `/api/interviews/${c2.roomId}/start`, { token: intr.token });
  await t.api('POST', `/api/interviews/${c2.roomId}/finish`, { token: intr.token });
  await t.api('POST', `/api/interviews/${c2.roomId}/score`, { token: intr.token, body: { score: 40 } });

  const d = await t.api('GET', '/api/interviewer/dashboard', { token: intr.token });
  assert.equal(d.status, 200);
  assert.deepEqual(Object.keys(d.json).sort(), ['averageScoreGiven', 'candidatesReviewed', 'interviewsConducted', 'recentCandidateReviews']);
  assert.equal(d.json.interviewsConducted, 3);
  assert.equal(d.json.candidatesReviewed, 3); // 85, 55, 40
  assert.equal(d.json.averageScoreGiven, 60);
  const rev = d.json.recentCandidateReviews;
  assert.deepEqual(rev.map((x) => [x.score, x.decision]), [[40, 'Reject'], [55, 'Reject'], [85, 'Advance']]);
  assert.deepEqual(rev.map((x) => x.color), ['bg-blue-500', 'bg-violet-500', 'bg-emerald-500']);
  assert.equal(rev[0].candidateName, 'Other Candidate');
  assert.equal(rev[0].initials, 'OC');
  assert.equal(rev[0].interviewTitle, 'Second');
  assert.equal(rev[0].targetRole, 'QA');
  assert.equal(rev[0].candidateId, cand2.id);
  assert.match(rev[0].createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(rev[0]).sort(), ['candidateEmail', 'candidateId', 'candidateName', 'color', 'createdAt', 'decision', 'initials', 'interviewId', 'interviewTitle', 'roomId', 'score', 'targetRole']);
});

test('candidate dashboard picks up real-interview stats', async () => {
  const d = (await t.api('GET', '/api/candidate/dashboard', { token: cand.token })).json;
  assert.equal(d.totalCompletedRealInterviews, 2);
  assert.equal(d.averageRealInterviewScore, 70); // (85 + 55) / 2
  assert.equal(d.stats.averageRealInterviewScore, 70);
});

test('notifications API: ownership, read, read-all', async () => {
  const list = (await t.api('GET', '/api/notifications', { token: cand.token })).json;
  assert.ok(list.length >= 4);
  assert.ok(list.every((n, i) => i === 0 || list[i - 1].createdAt >= n.createdAt), 'sorted newest first');
  assert.deepEqual(Object.keys(list[0]).sort(), ['createdAt', 'id', 'message', 'read', 'recipientUserId', 'relatedInterviewId', 'roomId', 'title', 'type']);

  const target = list.find((n) => !n.read);
  const mark = await t.api('PUT', `/api/notifications/${target.id}/read`, { token: cand.token });
  assert.equal(mark.status, 200);
  assert.equal(mark.json.read, true);
  const foreign = await t.api('PUT', `/api/notifications/${target.id}/read`, { token: cand2.token });
  assert.deepEqual([foreign.status, foreign.json.message], [404, 'Notification not found']);
  assert.equal((await t.api('PUT', '/api/notifications/zzz/read', { token: cand.token })).status, 404);

  const all = await t.api('PUT', '/api/notifications/read-all', { token: cand.token });
  assert.deepEqual([all.status, all.text], [200, '']);
  assert.ok((await t.api('GET', '/api/notifications', { token: cand.token })).json.every((n) => n.read));
  assert.ok((await t.api('GET', '/api/notifications', { token: intr.token })).json.some((n) => !n.read), "other users' notifications untouched");
});
