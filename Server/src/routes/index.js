'use strict';

/**
 * Wires every route. Authorization (public / authenticated / role) is enforced centrally by
 * middleware/authorize.js, which mirrors SecurityConfig, so routes only bind handlers.
 */
const express = require('express');
const wrap = require('../utils/asyncHandler');

const wrapAll = (handlers) =>
  Object.fromEntries(Object.entries(handlers).map(([k, fn]) => [k, wrap(fn)]));

function buildRoutes(services) {
  const c = (name) => wrapAll(require(`../controllers/${name}`)(services));
  const api = express.Router();

  // ---- /api/auth ----
  const auth = c('authController');
  api.post('/auth/register-candidate', auth.registerCandidate);
  api.post('/auth/register-interviewer', auth.registerInterviewer);
  api.post('/auth/login-candidate', auth.loginCandidate);
  api.post('/auth/login-interviewer', auth.loginInterviewer);
  api.get('/auth/test', auth.test);

  // ---- /api/user ----
  const user = c('userController');
  api.get('/user/profile', user.profile);
  api.get('/user/me', user.me);
  api.put('/user/me', user.updateMe);

  // ---- /api/candidate ----
  const cand = c('candidateController');
  api.put('/candidate/profile', cand.updateProfile);
  api.post('/candidate/skills', cand.addSkill);
  api.delete('/candidate/skills/:skill', cand.deleteSkill);
  api.post('/candidate/targets', cand.addTarget);
  api.delete('/candidate/targets/:target', cand.deleteTarget);
  api.get('/candidate/dashboard', cand.dashboard);
  api.get('/candidate/dashboard/readiness', cand.readiness);
  api.get('/candidate/dashboard/skills', cand.skills);
  api.get('/candidate/dashboard/sessions', cand.sessions);
  api.get('/candidate/practice/questions', cand.practiceQuestions);
  api.get('/candidate/practice/questions/:id', cand.practiceQuestion);
  api.get('/candidate/practice/progress', cand.practiceProgress);

  // ---- /api/code-editor ----
  const editor = c('codeEditorController');
  api.get('/code-editor/questions/:id', editor.question);
  api.get('/code-editor/questions/:id/starter-code', editor.starterCode);
  api.get('/code-editor/questions/:id/testcases', editor.testCases);
  api.post('/code-editor/run', editor.run);
  api.post('/code-editor/questions/:id/submit', editor.submit);
  api.get('/code-editor/test-online-compiler', editor.testOnlineCompiler);

  // ---- /api/interview (AI mock) and /api/history ----
  const ai = c('aiInterviewController');
  api.post('/interview/generate', ai.generate);
  api.post('/interview/evaluate', ai.evaluate);
  api.get('/history', ai.history);
  api.get('/history/:id', ai.historyItem);

  // ---- /api/interviews (rooms) - static paths BEFORE the /:roomId ones ----
  const iv = c('interviewController');
  api.post('/interviews', iv.create);
  api.get('/interviews/current', iv.current);
  api.get('/interviews/history', iv.history);
  api.get('/interviews/scores/given', iv.scoresGiven);
  api.get('/interviews/scores/received', iv.scoresReceived);
  api.post('/interviews/score', iv.submitScore);
  api.get('/interviews/:roomId', iv.get);
  api.post('/interviews/:roomId/start', iv.start);
  api.post('/interviews/:roomId/join', iv.join);
  api.post('/interviews/:roomId/finish', iv.finish);
  api.post('/interviews/:roomId/end', iv.finish);
  api.post('/interviews/:roomId/score', iv.submitScoreWithRoomId);
  api.get('/interviews/:roomId/scores', iv.scores);
  api.put('/interviews/:roomId/score/candidate', iv.scoreCandidate);
  api.put('/interviews/:roomId/score/interviewer', iv.scoreInterviewer);
  api.get('/interviews/:roomId/code', iv.code);
  api.post('/interviews/:roomId/run', iv.run);

  // ---- /api/interviewer ----
  const ivr = c('interviewerController');
  api.get('/interviewer/dashboard', ivr.dashboard);

  // ---- /api/notifications ----
  const n = c('notificationController');
  api.get('/notifications', n.list);
  api.put('/notifications/read-all', n.markAllRead); // before /:id/read
  api.put('/notifications/:id/read', n.markRead);

  return api;
}

module.exports = { buildRoutes };
