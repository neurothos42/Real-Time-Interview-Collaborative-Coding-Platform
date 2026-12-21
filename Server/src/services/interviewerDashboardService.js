'use strict';

/** Port of interviewer.service.InterviewerDashboardService */
const { InterviewRoom, InterviewScore } = require('../models');
const { ApiError } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { localDateTimeString } = require('../utils/dates');
const { javaTrim, javaSplit } = require('../utils/javaCompat');

const COLOR_PALETTE = ['bg-blue-500', 'bg-violet-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500', 'bg-cyan-500'];
const trimmedEmpty = (s) => s === null || s === undefined || javaTrim(s) === '';

function getInitials(name) {
  if (trimmedEmpty(name)) return 'C';
  const parts = javaSplit(javaTrim(name), /[ \t\n\u000B\f\r]+/);
  if (parts.length === 1) return parts[0].substring(0, Math.min(2, parts[0].length)).toUpperCase();
  return ('' + parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

function createInterviewerDashboardService({ userService }) {
  async function getDashboard(auth) {
    const interviewer = await userService.getLoggedInUser(auth);
    if (String(interviewer.role || '').toLowerCase() !== 'interviewer') {
      throw new ApiError('Only interviewers can access interviewer dashboard', 403);
    }
    const uid = String(interviewer._id);

    const completed = await InterviewRoom.find({ interviewerId: uid, status: 'COMPLETED' }).sort({ createdAt: -1 }).lean();
    const scoresGiven = await InterviewScore.find({ scorerUserId: uid, scorerRole: 'INTERVIEWER' }).sort({ createdAt: -1 }).lean();

    let averageScoreGiven = null;
    if (scoresGiven.length) {
      const avg = scoresGiven.reduce((a, s) => a + (s.score || 0), 0) / scoresGiven.length;
      averageScoreGiven = Math.round(avg * 10.0) / 10.0;
    }

    const byRoomId = new Map();
    const byId = new Map();
    for (const i of completed) {
      if (i.roomId && !byRoomId.has(i.roomId)) byRoomId.set(i.roomId, i);
      if (!byId.has(String(i._id))) byId.set(String(i._id), i);
    }

    const userCache = new Map();
    const lookupUser = async (id) => {
      if (!id) return null;
      if (!userCache.has(id)) userCache.set(id, findLeanById(require('../models').User, id));
      return userCache.get(id);
    };

    const recentCandidateReviews = [];
    let colorIndex = 0;
    for (const score of scoresGiven) {
      let interview = null;
      if (score.roomId) interview = byRoomId.get(score.roomId) || null;
      if (!interview && score.interviewId) interview = byId.get(score.interviewId) || null;

      const candidate = await lookupUser(score.recipientUserId);
      let candidateName = 'Candidate';
      let candidateEmail = '';
      let candidateTitle = 'Software Engineer';
      if (candidate) {
        if (!trimmedEmpty(candidate.name)) candidateName = candidate.name;
        else if (interview && interview.candidateEmail) candidateName = interview.candidateEmail;
        if (candidate.email !== null && candidate.email !== undefined) candidateEmail = candidate.email;
        else if (interview && interview.candidateEmail) candidateEmail = interview.candidateEmail;
        if (!trimmedEmpty(candidate.title)) candidateTitle = candidate.title;
      } else if (interview && interview.candidateEmail) {
        candidateName = interview.candidateEmail;
        candidateEmail = interview.candidateEmail;
      }

      const targetRole = interview && interview.targetRole ? interview.targetRole : candidateTitle;
      const interviewTitle = interview ? interview.title ?? null : 'Technical Interview';
      const roomId = score.roomId ? score.roomId : interview ? interview.roomId ?? '' : '';
      const scoreVal = score.score !== undefined && score.score !== null ? score.score : 0;
      const decision = scoreVal >= 80 ? 'Advance' : scoreVal >= 60 ? 'Hold' : 'Reject';

      recentCandidateReviews.push({
        candidateId: score.recipientUserId ?? null,
        candidateName,
        candidateEmail,
        targetRole,
        score: scoreVal,
        interviewId: score.interviewId ?? null,
        roomId,
        interviewTitle,
        decision,
        initials: getInitials(candidateName),
        color: COLOR_PALETTE[colorIndex % COLOR_PALETTE.length],
        createdAt: localDateTimeString(score.createdAt),
      });
      colorIndex++;
    }

    return {
      interviewsConducted: completed.length,
      candidatesReviewed: scoresGiven.length,
      averageScoreGiven,
      recentCandidateReviews,
    };
  }
  return { getDashboard };
}

module.exports = { createInterviewerDashboardService, getInitials };
