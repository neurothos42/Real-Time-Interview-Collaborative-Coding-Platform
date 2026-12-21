'use strict';

/** Port of candidate.service.QuestionSubmissionService */
const { QuestionSubmission } = require('../models');

const toLong = (v) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};

function createQuestionSubmissionService() {
  /**
   * One submission document per (user, question): latest attempt overwrites the code/result,
   * coding time accumulates, status is SOLVED only when every test case passed.
   */
  async function saveSubmission(userId, questionId, language, code, passedTestCases, totalTestCases, codingTimeSeconds) {
    const status = passedTestCases === totalTestCases ? 'SOLVED' : 'ATTEMPTED';
    const doc = await QuestionSubmission.findOneAndUpdate(
      { userId, questionId },
      {
        $set: { language, code, passedTestCases, totalTestCases, status, submittedAt: new Date() },
        $inc: { codingTimeSeconds: toLong(codingTimeSeconds) },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean();
    return doc;
  }

  async function getSolvedQuestionIds(userId) {
    if (!userId) return new Set();
    const rows = await QuestionSubmission.find({ userId, status: 'SOLVED' }, { questionId: 1 }).lean();
    return new Set(rows.map((r) => r.questionId).filter((q) => q !== null && q !== undefined));
  }

  async function getSolvedCount(userId) {
    return QuestionSubmission.countDocuments({ userId, status: 'SOLVED' });
  }

  /** Single read for the dashboard: solved count, total coding time and solved ids. */
  async function getUserSubmissionStats(userId) {
    if (!userId) return { solvedCount: 0, totalCodingTimeSeconds: 0, solvedQuestionIds: new Set() };
    const subs = await QuestionSubmission.find({ userId }, { status: 1, questionId: 1, codingTimeSeconds: 1 }).lean();
    let solvedCount = 0;
    let total = 0;
    const ids = new Set();
    for (const s of subs) {
      total += s.codingTimeSeconds || 0;
      if (s.status === 'SOLVED') {
        solvedCount++;
        if (s.questionId) ids.add(s.questionId);
      }
    }
    return { solvedCount, totalCodingTimeSeconds: total, solvedQuestionIds: ids };
  }

  return { saveSubmission, getSolvedQuestionIds, getSolvedCount, getUserSubmissionStats };
}

module.exports = { createQuestionSubmissionService };
