'use strict';

/** Port of candidate.service.CandidateDashboardService */
const { MockInterview, InterviewRoom, InterviewScore } = require('../models');
const { formatMonthDayYear } = require('../utils/dates');
const { isBlank } = require('../utils/javaCompat');
const logger = require('../utils/logger');

const int0 = (v) => (typeof v === 'number' ? Math.trunc(v) : 0);
const round1 = (x) => Math.round(x * 10.0) / 10.0;
const average = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

// Projection used by findSummaryByUserIdOrderByCreatedAtDesc (drops the heavy parts).
const SUMMARY_EXCLUDE = {
  questions: 0,
  answers: 0,
  'evaluation.questionAnalysis': 0,
  'evaluation.strengths': 0,
  'evaluation.weaknesses': 0,
  'evaluation.improvements': 0,
  'evaluation.hiringRecommendation': 0,
};

function createCandidateDashboardService({ userService, practiceQuestionService, questionSubmissionService }) {
  async function getMockInterviewsSummary(userId) {
    try {
      const list = await MockInterview.find({ userId }, SUMMARY_EXCLUDE).sort({ createdAt: -1 }).lean();
      if (list.length) return list;
    } catch (e) {
      logger.debug(`Summary projection failed: ${e.message}`);
    }
    try {
      return await MockInterview.find({ userId }).sort({ createdAt: -1 }).lean();
    } catch {
      return [];
    }
  }

  const evaluatedOnly = (list) => list.filter((i) => i.evaluation);

  function readinessChart(evaluated) {
    return [...evaluated].reverse().map((i, idx) => ({ week: `Mock ${idx + 1}`, score: int0(i.evaluation.overallScore) }));
  }

  function skillBreakdown(evaluated) {
    if (!evaluated.length) return { confidence: 0, technical: 0, readiness: 0, problemSolving: 0, communication: 0 };
    const avg = (f) => Math.round(average(evaluated.map((i) => int0(i.evaluation[f]))));
    return {
      confidence: avg('confidenceScore'),
      technical: avg('technicalScore'),
      readiness: avg('overallScore'),
      problemSolving: avg('problemSolvingScore'),
      communication: avg('communicationScore'),
    };
  }

  function sessions(list) {
    return list.map((i) => ({
      title: !isBlank(i.role) ? i.role : 'Mock Interview',
      date: i.createdAt ? formatMonthDayYear(i.createdAt) : 'Recent',
      duration: !isBlank(i.difficulty) ? i.difficulty : 'Standard',
      score: i.evaluation ? int0(i.evaluation.overallScore) : null,
      status: i.evaluation ? 'COMPLETED' : 'IN_PROGRESS',
    }));
  }

  async function averageRealScore(userId) {
    try {
      const scores = await InterviewScore.find({ recipientUserId: userId, scorerRole: 'INTERVIEWER' }).lean();
      if (scores.length) {
        if (scores.some((s) => s.score === null || s.score === undefined)) return null; // NPE swallowed in Java
        return round1(average(scores.map((s) => s.score)));
      }
    } catch {
      /* ignored */
    }
    return null;
  }

  async function getDashboard(auth) {
    const user = await userService.getLoggedInUser(auth);
    const userId = String(user._id);

    const [subStats, mocks, realCount, avgReal] = await Promise.all([
      questionSubmissionService.getUserSubmissionStats(userId).catch(() => null),
      getMockInterviewsSummary(userId),
      InterviewRoom.countDocuments({ candidateId: userId, status: 'COMPLETED' }).catch(() => 0),
      averageRealScore(userId),
    ]);

    const solvedQuestions = subStats ? subStats.solvedCount : 0;
    const codingTimeSeconds = subStats ? subStats.totalCodingTimeSeconds : 0;
    const solvedQuestionIds = subStats ? subStats.solvedQuestionIds : new Set();

    const mockCount = mocks.length;
    const readinessScore = mocks.length && mocks[0].evaluation ? int0(mocks[0].evaluation.overallScore) : 0;
    const evaluated = evaluatedOnly(mocks);

    let weeklyImprovement = 0;
    if (evaluated.length >= 2) {
      weeklyImprovement = int0(evaluated[0].evaluation.overallScore) - int0(evaluated[1].evaluation.overallScore);
    }

    let questions = [];
    try {
      questions = await practiceQuestionService.getDashboardPracticeQuestions(solvedQuestionIds);
    } catch {
      /* ignored */
    }
    if (!questions || questions.length === 0) {
      questions = await practiceQuestionService.getPracticeQuestions(auth, null);
    }

    let lastMockResult = { title: null, date: null, status: null, score: null };
    if (evaluated.length) {
      const latest = evaluated[0];
      lastMockResult = {
        title: !isBlank(latest.role) ? latest.role : 'Mock Interview',
        date: latest.createdAt ? formatMonthDayYear(latest.createdAt) : 'Recent',
        status: 'COMPLETED',
        score: int0(latest.evaluation.overallScore),
      };
    }

    return {
      user: {
        id: userId,
        name: user.name ?? null,
        email: user.email ?? null,
        title: user.title ?? null,
        location: user.location ?? null,
        avatar: user.avatar ?? null,
        about: user.about ?? null,
        readinessScore,
      },
      stats: {
        questionsSolved: solvedQuestions,
        codingTimeSeconds,
        mockSessions: mockCount,
        weeklyImprovement,
        totalCompletedRealInterviews: realCount,
        totalCompletedMockInterviews: mockCount,
        averageRealInterviewScore: avgReal,
      },
      skillBreakdown: skillBreakdown(evaluated),
      progressHistory: readinessChart(evaluated),
      practiceQuestions: questions || [],
      mockSessions: sessions(mocks),
      lastMockResult,
      rooms: [],
      skills: Array.isArray(user.skills) ? user.skills : [],
      targets: Array.isArray(user.targets) ? user.targets : [],
      experience: [],
      totalCompletedRealInterviews: realCount,
      totalCompletedMockInterviews: mockCount,
      averageRealInterviewScore: avgReal,
    };
  }

  async function forCurrentUser(auth) {
    const user = await userService.getLoggedInUser(auth);
    return getMockInterviewsSummary(String(user._id));
  }

  return {
    getDashboard,
    getReadinessChart: async (auth) => readinessChart(evaluatedOnly(await forCurrentUser(auth))),
    getSkillBreakdown: async (auth) => skillBreakdown(evaluatedOnly(await forCurrentUser(auth))),
    getSessions: async (auth) => sessions(await forCurrentUser(auth)),
  };
}

module.exports = { createCandidateDashboardService };
