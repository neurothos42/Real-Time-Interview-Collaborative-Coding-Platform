'use strict';

/** Port of candidate.service.PracticeQuestionService */
const { Question } = require('../models');
const { badRequest } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { isBlank } = require('../utils/javaCompat');

const SUMMARY_FIELDS = { title: 1, category: 1, difficulty: 1, estimatedTime: 1 };
const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'];

function parseDifficulty(value) {
  const up = String(value).toUpperCase();
  if (!DIFFICULTIES.includes(up)) {
    throw badRequest(`No enum constant com.interviewplatform.backend.model.Difficulty.${up}`);
  }
  return up;
}

function toPracticeResponse(q, solvedIds) {
  return {
    id: String(q._id),
    title: q.title ?? null,
    topic: q.category ?? null,
    difficulty: q.difficulty ?? null,
    done: !!solvedIds && solvedIds.has(String(q._id)),
    time: q.estimatedTime === undefined || q.estimatedTime === null ? null : `${q.estimatedTime} min`,
  };
}

function createPracticeQuestionService({ userService, questionSubmissionService }) {
  async function listSummaries(difficulty, limit, solvedIds) {
    const filter = isBlank(difficulty) ? {} : { difficulty: parseDifficulty(difficulty) };
    let query = Question.find(filter, SUMMARY_FIELDS);
    if (limit > 0) query = query.limit(limit);
    const questions = await query.lean();
    return questions.map((q) => toPracticeResponse(q, solvedIds));
  }

  async function getPracticeQuestions(auth, difficulty, limit = 0, solvedIdsOverride) {
    let solvedIds = solvedIdsOverride;
    if (!solvedIds) {
      const user = await userService.getLoggedInUser(auth);
      solvedIds = await questionSubmissionService.getSolvedQuestionIds(String(user._id));
    }
    return listSummaries(difficulty, limit, solvedIds);
  }

  /** Bounded (50) preview used by the candidate dashboard. */
  async function getDashboardPracticeQuestions(solvedIds) {
    const questions = await Question.find({}, SUMMARY_FIELDS).limit(50).lean();
    return questions.map((q) => toPracticeResponse(q, solvedIds));
  }

  async function getPracticeProgress(auth) {
    const user = await userService.getLoggedInUser(auth);
    return {
      completed: await questionSubmissionService.getSolvedCount(String(user._id)),
      total: await Question.countDocuments({}),
    };
  }

  async function getQuestionById(id) {
    const q = await findLeanById(Question, id);
    if (!q) throw badRequest('Question not found');

    const examples = [];
    for (const ex of q.examples || []) {
      let s = '';
      if (ex.input && !isBlank(ex.input)) s += 'Input: ' + ex.input;
      if (ex.output && !isBlank(ex.output)) s += '\nOutput: ' + ex.output;
      if (ex.explanation && !isBlank(ex.explanation)) s += '\nExplanation: ' + ex.explanation;
      examples.push(s);
    }
    return {
      // NOTE: the original API exposes the external problem id here (not the Mongo _id).
      id: q.externalProblemId ?? null,
      title: q.title ?? null,
      category: q.category ?? null,
      difficulty: q.difficulty ?? null,
      description: q.description ?? null,
      examples,
      constraints: q.constraints ?? null,
      tags: q.tags ?? null,
      starterCode: q.starterCode ? q.starterCode.java ?? null : null,
    };
  }

  async function getStarterCode(questionId, language) {
    const q = await findLeanById(Question, questionId);
    if (!q) throw badRequest('Question not found');
    if (!q.starterCode) throw badRequest('Starter code not available');

    let code;
    switch (String(language).toLowerCase()) {
      case 'java': code = q.starterCode.java; break;
      case 'python':
      case 'python3': code = q.starterCode.python; break;
      case 'cpp':
      case 'c++': code = q.starterCode.cpp; break;
      case 'javascript':
      case 'js': code = q.starterCode.javascript; break;
      default: throw badRequest('Unsupported language');
    }
    return { language, code: code ?? null };
  }

  async function getTestCases(questionId) {
    const q = await findLeanById(Question, questionId);
    if (!q) throw badRequest('Question not found');

    if (Array.isArray(q.testCases) && q.testCases.length > 0) {
      return q.testCases.map((t) => ({
        input: t.input ?? null,
        expectedOutput: t.expectedOutput ?? null,
        hidden: !!t.hidden,
      }));
    }
    return (q.examples || []).map((e) => ({ input: e.input ?? null, expectedOutput: e.output ?? null, hidden: false }));
  }

  return {
    getPracticeQuestions,
    getDashboardPracticeQuestions,
    getPracticeProgress,
    getQuestionById,
    getStarterCode,
    getTestCases,
  };
}

module.exports = { createPracticeQuestionService };
