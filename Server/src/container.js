'use strict';

/** Composition root: builds every service once (replaces Spring's dependency injection). */
const { createJwtUtil } = require('./utils/jwt');
const { createUserService } = require('./services/userService');
const { createNotificationService } = require('./services/notificationService');
const { createOnlineCompilerClient } = require('./services/onlineCompilerClient');
const { createGeminiService } = require('./services/geminiService');
const { createInterviewService } = require('./services/interviewService');
const { createQuestionSubmissionService } = require('./services/questionSubmissionService');
const { createPracticeQuestionService } = require('./services/practiceQuestionService');
const { createCodeExecutionService } = require('./services/codeExecutionService');
const { createCandidateProfileService } = require('./services/candidateProfileService');
const { createCandidateDashboardService } = require('./services/candidateDashboardService');
const { createInterviewerDashboardService } = require('./services/interviewerDashboardService');
const { createAIInterviewService } = require('./services/aiInterviewService');

function createContainer(config) {
  const jwtUtil = createJwtUtil(config.jwtSecret);
  const userService = createUserService({ jwtUtil });
  const notificationService = createNotificationService({ userService });
  const onlineCompilerClient = createOnlineCompilerClient(config.onlineCompiler);
  const geminiService = createGeminiService(config.gemini);
  const questionSubmissionService = createQuestionSubmissionService();
  const interviewService = createInterviewService({ userService, notificationService, onlineCompilerClient });
  const practiceQuestionService = createPracticeQuestionService({ userService, questionSubmissionService });
  const codeExecutionService = createCodeExecutionService({ userService, questionSubmissionService, onlineCompilerClient });
  const candidateProfileService = createCandidateProfileService({ userService });
  const candidateDashboardService = createCandidateDashboardService({ userService, practiceQuestionService, questionSubmissionService });
  const interviewerDashboardService = createInterviewerDashboardService({ userService });
  const aiInterviewService = createAIInterviewService({ geminiService, userService });

  return {
    jwtUtil,
    userService,
    notificationService,
    onlineCompilerClient,
    geminiService,
    questionSubmissionService,
    interviewService,
    practiceQuestionService,
    codeExecutionService,
    candidateProfileService,
    candidateDashboardService,
    interviewerDashboardService,
    aiInterviewService,
  };
}

module.exports = { createContainer };
