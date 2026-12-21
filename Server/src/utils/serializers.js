'use strict';

/**
 * Response mappers. They reproduce the JSON that Jackson emitted for the original
 * entities/DTOs: every declared property is present (null when unset), dates use the
 * LocalDateTime / Instant formats, and `password` is never serialised.
 */
const { localDateTimeString, instantString } = require('./dates');

const idOf = (doc) => (doc && doc._id !== undefined && doc._id !== null ? String(doc._id) : null);
const nn = (v) => (v === undefined ? null : v);

/** DTO UserResponse */
function userResponse(u) {
  return {
    id: idOf(u),
    name: nn(u.name),
    email: nn(u.email),
    role: nn(u.role),
    title: nn(u.title),
    location: nn(u.location),
    avatar: nn(u.avatar),
    about: nn(u.about),
  };
}

/** Entity User (register endpoints returned the entity; password is write-only) */
function userEntity(u) {
  return {
    id: idOf(u),
    name: nn(u.name),
    email: nn(u.email),
    role: nn(u.role),
    title: nn(u.title),
    location: nn(u.location),
    avatar: nn(u.avatar),
    about: nn(u.about),
    skills: Array.isArray(u.skills) ? u.skills : [],
    targets: Array.isArray(u.targets) ? u.targets : [],
  };
}

/** interview.model.Interview */
function interviewJson(i) {
  return {
    id: idOf(i),
    roomId: nn(i.roomId),
    title: nn(i.title),
    targetRole: nn(i.targetRole),
    interviewType: nn(i.interviewType),
    interviewerId: nn(i.interviewerId),
    candidateId: nn(i.candidateId),
    candidateEmail: nn(i.candidateEmail),
    observerId: nn(i.observerId),
    candidateNotes: nn(i.candidateNotes),
    status: nn(i.status),
    createdAt: localDateTimeString(i.createdAt),
    startedAt: localDateTimeString(i.startedAt),
    candidateJoinedAt: localDateTimeString(i.candidateJoinedAt),
    endedAt: localDateTimeString(i.endedAt),
    updatedAt: localDateTimeString(i.updatedAt),
    candidateScore: nn(i.candidateScore),
    interviewerScore: nn(i.interviewerScore),
    currentCode: nn(i.currentCode),
    language: nn(i.language),
    codes: i.codes && typeof i.codes === 'object' ? i.codes : {},
  };
}

/** InterviewScoreResponse */
function scoreJson(s) {
  return {
    id: idOf(s),
    interviewId: nn(s.interviewId),
    roomId: nn(s.roomId),
    scorerUserId: nn(s.scorerUserId),
    scorerRole: nn(s.scorerRole),
    recipientUserId: nn(s.recipientUserId),
    recipientRole: nn(s.recipientRole),
    score: nn(s.score),
    createdAt: localDateTimeString(s.createdAt),
    updatedAt: localDateTimeString(s.updatedAt),
  };
}

/** notification.model.Notification */
function notificationJson(n) {
  return {
    id: idOf(n),
    recipientUserId: nn(n.recipientUserId),
    type: nn(n.type),
    title: nn(n.title),
    message: nn(n.message),
    relatedInterviewId: nn(n.relatedInterviewId),
    roomId: nn(n.roomId),
    read: !!n.read,
    createdAt: localDateTimeString(n.createdAt),
  };
}

const int0 = (v) => (typeof v === 'number' ? Math.trunc(v) : 0);

/** bot.entity.Interview.Evaluation */
function evaluationJson(e) {
  if (!e) return null;
  return {
    overallScore: int0(e.overallScore),
    technicalScore: int0(e.technicalScore),
    communicationScore: int0(e.communicationScore),
    problemSolvingScore: int0(e.problemSolvingScore),
    confidenceScore: int0(e.confidenceScore),
    strengths: nn(e.strengths),
    weaknesses: nn(e.weaknesses),
    improvements: nn(e.improvements),
    questionAnalysis: Array.isArray(e.questionAnalysis)
      ? e.questionAnalysis.map((q) => ({
          question: nn(q.question),
          answer: nn(q.answer),
          feedback: nn(q.feedback),
          score: int0(q.score),
        }))
      : null,
    hiringRecommendation: nn(e.hiringRecommendation),
  };
}

/** bot.entity.Interview (AI mock interview) */
function mockInterviewJson(m) {
  return {
    id: idOf(m),
    userId: nn(m.userId),
    role: nn(m.role),
    experience: nn(m.experience),
    difficulty: nn(m.difficulty),
    questionCount: int0(m.questionCount),
    questions: nn(m.questions),
    answers: nn(m.answers),
    evaluation: evaluationJson(m.evaluation),
    createdAt: instantString(m.createdAt),
  };
}

module.exports = {
  idOf,
  userResponse,
  userEntity,
  interviewJson,
  scoreJson,
  notificationJson,
  evaluationJson,
  mockInterviewJson,
};
