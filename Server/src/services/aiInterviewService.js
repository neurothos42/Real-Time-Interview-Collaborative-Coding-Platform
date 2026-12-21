'use strict';

/** Ports of bot.service.AIInterviewService and HistoryService */
const { MockInterview } = require('../models');
const { ApiError, badRequest } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { mockInterviewJson, evaluationJson } = require('../utils/serializers');
const { instantString } = require('../utils/dates');
const { validateGenerate, validateEvaluate } = require('../validators/aiInterviewValidator');

// ---- Jackson JsonNode accessor semantics (asInt / asText) ----
const isMissing = (v) => v === undefined;
function asInt(v, def) {
  if (v === undefined || v === null) return def;
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const t = v.trim();
    if (/^[+-]?\d+$/.test(t)) return Math.trunc(Number(t));
    if (t !== '' && Number.isFinite(Number(t))) return Math.trunc(Number(t));
    return def;
  }
  return def;
}
function asText(v, def) {
  if (v === undefined || v === null) return def === undefined ? (v === null ? 'null' : '') : def;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return ''; // containers
}
const toStringList = (node) => (Array.isArray(node) ? node.map((i) => asText(i)) : []);

function mapEvaluation(node) {
  const n = node && typeof node === 'object' && !Array.isArray(node) ? node : {};
  const analysis = Array.isArray(n.question_analysis)
    ? n.question_analysis.map((item) => {
        const it = item && typeof item === 'object' ? item : {};
        return {
          question: asText(it.question, ''),
          answer: asText(it.answer, ''),
          feedback: asText(it.feedback, ''),
          score: asInt(it.score, 0),
        };
      })
    : [];
  return {
    overallScore: asInt(n.overall_score, 0),
    technicalScore: asInt(n.technical_score, 0),
    communicationScore: asInt(n.communication_score, 0),
    problemSolvingScore: asInt(n.problem_solving_score, 0),
    confidenceScore: asInt(n.confidence_score, 0),
    strengths: toStringList(n.strengths),
    weaknesses: toStringList(n.weaknesses),
    improvements: toStringList(n.improvements),
    hiringRecommendation: asText(n.hiring_recommendation, 'Borderline'),
    questionAnalysis: analysis,
  };
}

function createAIInterviewService({ geminiService, userService }) {
  async function generateQuestions(body) {
    validateGenerate(body);
    const result = await geminiService.generateQuestions(body.role, body.experience, body.difficulty, Math.trunc(Number(body.questionCount)));
    const arr = result && result.questions;
    if (!Array.isArray(arr) || arr.length === 0) throw new ApiError('AI did not return any questions', 502);
    return { questions: arr.map((q) => asText(q)) };
  }

  async function evaluateInterview(auth, body) {
    validateEvaluate(body);
    const answers = {};
    if (body.answers) for (const [k, v] of Object.entries(body.answers)) answers[k] = v === null ? null : String(v);
    const questions = body.questions.map((q) => (q === null ? null : String(q)));

    const result = await geminiService.evaluateAnswers(body.role, body.experience, body.difficulty, questions, answers);
    const evaluation = mapEvaluation(result);

    // Identity comes ONLY from the authenticated JWT, never from the request body.
    const currentUser = await userService.getLoggedInUser(auth);
    const saved = await MockInterview.create({
      userId: String(currentUser._id),
      role: body.role,
      experience: body.experience,
      difficulty: body.difficulty,
      questionCount: questions.length,
      questions,
      answers: body.answers ? answers : undefined,
      evaluation,
      createdAt: new Date(),
    });
    return { interviewId: String(saved._id), evaluation: evaluationJson(evaluation) };
  }

  /** GET /api/history */
  async function getHistory(auth) {
    const user = await userService.getLoggedInUser(auth);
    const list = await MockInterview.find(
      { userId: String(user._id) },
      { role: 1, difficulty: 1, 'evaluation.overallScore': 1, createdAt: 1 }
    ).sort({ createdAt: -1 }).lean();
    return list.map((i) => ({
      id: String(i._id),
      role: i.role ?? null,
      difficulty: i.difficulty ?? null,
      score: i.evaluation ? asInt(i.evaluation.overallScore, 0) : 0,
      createdAt: instantString(i.createdAt),
    }));
  }

  /** GET /api/history/{id} */
  async function getHistoryItem(auth, id) {
    const user = await userService.getLoggedInUser(auth);
    const interview = await findLeanById(MockInterview, id);
    if (!interview || interview.userId !== String(user._id)) throw new ApiError('Interview not found', 404);
    return mockInterviewJson(interview);
  }

  return { generateQuestions, evaluateInterview, getHistory, getHistoryItem };
}

module.exports = { createAIInterviewService, mapEvaluation };
