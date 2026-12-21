'use strict';

/** Port of interview.service.InterviewService */
const crypto = require('crypto');
const { InterviewRoom, InterviewScore } = require('../models');
const { ApiError, badRequest } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { interviewJson, scoreJson } = require('../utils/serializers');
const { formatMonthDayYearAtTime } = require('../utils/dates');
const { normalizeJavaExecutionSource } = require('./javaSourceNormalizer');
const { normalizeLanguage, getDefaultTemplate } = require('./languages');
const { RestClientError } = require('./onlineCompilerClient');
const broker = require('../websocket/broker');
const logger = require('../utils/logger');

const ci = (a, b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const blank = (s) => s === null || s === undefined || String(s).trim() === '';
const str = (v) => (v === undefined || v === null ? undefined : String(v));

/** Jackson-style Integer coercion for score payloads (numbers, numeric strings, floats truncated). */
function toInteger(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : null;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Math.trunc(Number(v));
  throw badRequest('JSON parse error: Cannot deserialize value of type `java.lang.Integer`');
}

function createInterviewService({ userService, notificationService, onlineCompilerClient }) {
  const findByRoomId = (roomId) => InterviewRoom.findOne({ roomId }).lean();

  /** findByRoomId(x).orElseGet(findById(x)) */
  async function findByRoomIdOrId(target) {
    return (await findByRoomId(target)) || (await findLeanById(InterviewRoom, target));
  }

  const notify = (...args) => notificationService.createAndSendNotification(...args);

  async function createInterview(auth, request) {
    const interviewer = await userService.getLoggedInUser(auth);
    if (!ci(interviewer.role, 'interviewer')) {
      throw new ApiError('Only interviewers can create interviews', 403);
    }

    let candidate;
    if (!blank(request.candidateEmail)) {
      const email = String(request.candidateEmail).trim();
      candidate = (await userService.findByEmailIgnoreCase(email)) || (await userService.findByEmail(email));
      if (!candidate) throw new ApiError(`Candidate not found with email: ${email}`, 404);
    } else if (!blank(request.candidateId)) {
      candidate = await userService.findById(String(request.candidateId).trim());
      if (!candidate) throw new ApiError('Candidate not found', 404);
    } else {
      throw new ApiError('Candidate email or candidate ID is required', 400);
    }
    if (!ci(candidate.role, 'candidate')) throw new ApiError('The selected user is not a candidate', 400);

    const now = new Date();
    const roomId = 'INT-' + crypto.randomUUID().substring(0, 8).toUpperCase();
    const created = await InterviewRoom.create({
      title: str(request.title),
      targetRole: str(request.targetRole),
      interviewType: str(request.interviewType),
      interviewerId: String(interviewer._id),
      candidateId: String(candidate._id),
      candidateEmail: candidate.email,
      candidateNotes: str(request.candidateNotes),
      roomId,
      status: 'CREATED',
      createdAt: now,
      updatedAt: now,
    });
    const saved = created.toObject();

    await notify(
      String(candidate._id),
      'INTERVIEW_SCHEDULED',
      'Interview Scheduled',
      `Your interview "${saved.title}" has been scheduled for ${formatMonthDayYearAtTime(now)}.`,
      String(saved._id),
      saved.roomId
    );
    return interviewJson(saved);
  }

  async function getCurrentRooms(auth) {
    const user = await userService.getLoggedInUser(auth);
    const status = { $in: ['CREATED', 'ACTIVE'] };
    let rooms;
    if (ci(user.role, 'interviewer')) {
      rooms = await InterviewRoom.find({ interviewerId: String(user._id), status }).sort({ createdAt: -1 }).lean();
    } else if (ci(user.role, 'candidate')) {
      rooms = await InterviewRoom.find({ candidateId: String(user._id), status }).sort({ createdAt: -1 }).lean();
    } else {
      throw badRequest('Invalid user role');
    }
    return rooms.map(interviewJson);
  }

  async function getInterviewByRoomId(auth, roomId) {
    if (blank(roomId)) throw new ApiError('Room ID is required', 400);
    const interview = await findByRoomId(roomId);
    if (!interview) throw new ApiError('Interview room not found', 404);
    const user = await userService.getLoggedInUser(auth);
    const uid = String(user._id);

    let authorized = false;
    if (ci(user.role, 'interviewer')) authorized = uid === interview.interviewerId;
    else if (ci(user.role, 'candidate')) authorized = uid === interview.candidateId;
    else if (ci(user.role, 'observer')) authorized = !!interview.observerId && uid === interview.observerId;
    if (!authorized) throw new ApiError('You are not authorized to access this interview room', 403);
    return interviewJson(interview);
  }

  async function startInterview(auth, roomId) {
    const interviewer = await userService.getLoggedInUser(auth);
    if (!ci(interviewer.role, 'interviewer')) throw badRequest('Only interviewers can start interviews');

    const interview = await findByRoomId(roomId);
    if (!interview) throw badRequest('Interview room not found');
    if (String(interviewer._id) !== interview.interviewerId) {
      throw badRequest('You are not the interviewer of this room');
    }
    if (!ci(interview.status, 'CREATED')) {
      throw badRequest(`Interview cannot be started. Current status: ${interview.status}`);
    }

    const now = new Date();
    await InterviewRoom.updateOne({ _id: interview._id }, { $set: { status: 'ACTIVE', startedAt: now, updatedAt: now } });
    const saved = { ...interview, status: 'ACTIVE', startedAt: now, updatedAt: now };
    logger.info(`Interview room ${roomId} started by interviewer ${interviewer.email}`);

    if (!saved.candidateJoinedAt) {
      await notify(
        saved.candidateId,
        'INTERVIEWER_WAITING',
        'Interviewer is Waiting',
        'Your interviewer is waiting for you to join the interview.',
        String(saved._id),
        saved.roomId
      );
    }
    return interviewJson(saved);
  }

  async function joinInterview(auth, roomId) {
    const candidate = await userService.getLoggedInUser(auth);
    if (!ci(candidate.role, 'candidate')) throw badRequest('Only candidates can join interviews');
    const interview = await findByRoomId(roomId);
    if (!interview) throw badRequest('Interview room not found');
    if (!ci(interview.status, 'ACTIVE')) throw badRequest('Interview is not active');
    if (String(candidate._id) !== interview.candidateId) {
      throw badRequest('You are not the candidate assigned to this interview');
    }
    return interviewJson(interview);
  }

  async function finishInterview(auth, roomId) {
    if (blank(roomId)) throw new ApiError('Room ID is required', 400);
    const interviewer = await userService.getLoggedInUser(auth);
    if (!ci(interviewer.role, 'interviewer')) throw new ApiError('Only interviewers can finish interviews', 403);

    const interview = await findByRoomId(roomId);
    if (!interview) throw new ApiError('Interview room not found', 404);
    if (String(interviewer._id) !== interview.interviewerId) {
      throw new ApiError('You are not authorized to finish this interview', 403);
    }
    if (ci(interview.status, 'COMPLETED')) return interviewJson(interview);
    if (!ci(interview.status, 'ACTIVE')) {
      throw new ApiError(`Interview cannot be finished. Current status: ${interview.status}`, 400);
    }

    const now = new Date();
    await InterviewRoom.updateOne({ _id: interview._id }, { $set: { status: 'COMPLETED', endedAt: now, updatedAt: now } });
    const saved = { ...interview, status: 'COMPLETED', endedAt: now, updatedAt: now };
    logger.info(`Interview room ${roomId} completed by interviewer ${interviewer.email}`);

    try {
      broker.convertAndSend(`/topic/interview/${roomId}/events`, {
        roomId,
        event: 'INTERVIEW_COMPLETED',
        status: 'COMPLETED',
        message: 'Interview has been completed by the interviewer.',
        initiatorRole: interviewer.role ?? null,
        initiatorId: String(interviewer._id),
        timestamp: Date.now(),
      });
    } catch (e) {
      logger.warn(`Failed to broadcast interview completion event for room ${roomId}: ${e.message}`);
    }

    const id = String(saved._id);
    await notify(saved.candidateId, 'INTERVIEW_COMPLETED', 'Interview Completed',
      `Your interview "${saved.title}" has been completed.`, id, saved.roomId);
    await notify(saved.interviewerId, 'INTERVIEW_COMPLETED', 'Interview Completed',
      `The interview "${saved.title}" has been completed.`, id, saved.roomId);
    if (saved.candidateScore === undefined || saved.candidateScore === null) {
      await notify(saved.interviewerId, 'EVALUATION_PENDING', 'Evaluation Pending',
        'You have an interview evaluation waiting for your review.', id, saved.roomId);
    }
    return interviewJson(saved);
  }

  async function submitScore(auth, interviewIdOrRoomId, rawScore) {
    if (blank(interviewIdOrRoomId)) throw new ApiError('Interview ID is required', 400);
    const currentUser = await userService.getLoggedInUser(auth);

    const score = toInteger(rawScore);
    if (score === null || score < 0 || score > 100) throw new ApiError('Score must be between 0 and 100', 400);

    const interview = await findByRoomIdOrId(String(interviewIdOrRoomId).trim());
    if (!interview) throw new ApiError('Interview room not found', 404);
    if (!ci(interview.status, 'COMPLETED')) {
      throw new ApiError('Interview must be completed before submitting evaluation', 400);
    }

    const uid = String(currentUser._id);
    const isInterviewer = uid === interview.interviewerId;
    const isCandidate = uid === interview.candidateId;
    if (!isInterviewer && !isCandidate) throw new ApiError('You are not authorized to score this interview', 403);
    if (isInterviewer && isCandidate) throw new ApiError('User cannot score themselves', 400);

    const interviewId = String(interview._id);
    const scorerRole = isInterviewer ? 'INTERVIEWER' : 'CANDIDATE';
    const recipientUserId = isInterviewer ? interview.candidateId : interview.interviewerId;
    const recipientRole = isInterviewer ? 'CANDIDATE' : 'INTERVIEWER';
    if (uid === recipientUserId) throw new ApiError('User cannot score themselves', 400);

    const duplicate = () => new ApiError('Score has already been submitted for this interview', 409);
    const already =
      (await InterviewScore.exists({ interviewId, scorerUserId: uid })) ||
      (await InterviewScore.exists({ roomId: interview.roomId, scorerUserId: uid }));
    if (already) throw duplicate();

    const now = new Date();
    let savedScore;
    try {
      savedScore = (
        await InterviewScore.create({
          interviewId,
          roomId: interview.roomId,
          scorerUserId: uid,
          scorerRole,
          recipientUserId,
          recipientRole,
          score,
          createdAt: now,
          updatedAt: now,
        })
      ).toObject();
    } catch (e) {
      if (e && e.code === 11000) throw duplicate(); // unique index race
      throw e;
    }

    await InterviewRoom.updateOne(
      { _id: interview._id },
      { $set: { [isInterviewer ? 'candidateScore' : 'interviewerScore']: score, updatedAt: now } }
    );

    if (isInterviewer) {
      await notify(recipientUserId, 'INTERVIEW_SCORE_RECEIVED', 'Interview Score Received',
        'Your interviewer submitted your interview score.', interviewId, interview.roomId);
    } else {
      await notify(recipientUserId, 'CANDIDATE_REVIEW_RECEIVED', 'Candidate Review Received',
        `${currentUser.name} submitted their interview review.`, interviewId, interview.roomId);
    }
    return scoreJson(savedScore);
  }

  async function getInterviewScores(auth, interviewIdOrRoomId) {
    if (blank(interviewIdOrRoomId)) throw new ApiError('Interview ID is required', 400);
    const currentUser = await userService.getLoggedInUser(auth);
    const interview = await findByRoomIdOrId(String(interviewIdOrRoomId).trim());
    if (!interview) throw new ApiError('Interview room not found', 404);

    const uid = String(currentUser._id);
    if (uid !== interview.interviewerId && uid !== interview.candidateId) {
      throw new ApiError('You are not authorized to view scores for this interview', 403);
    }

    let scores = await InterviewScore.find({ roomId: interview.roomId }).lean();
    if (scores.length === 0) scores = await InterviewScore.find({ interviewId: String(interview._id) }).lean();

    return {
      interviewId: String(interview._id),
      roomId: interview.roomId ?? null,
      candidateScore: interview.candidateScore ?? null,
      interviewerScore: interview.interviewerScore ?? null,
      scores: scores.map(scoreJson),
    };
  }

  async function getScoresGivenByCurrentUser(auth) {
    const u = await userService.getLoggedInUser(auth);
    const list = await InterviewScore.find({ scorerUserId: String(u._id) }).sort({ createdAt: -1 }).lean();
    return list.map(scoreJson);
  }

  async function getScoresReceivedByCurrentUser(auth) {
    const u = await userService.getLoggedInUser(auth);
    const list = await InterviewScore.find({ recipientUserId: String(u._id) }).sort({ createdAt: -1 }).lean();
    return list.map(scoreJson);
  }

  /** scoreCandidate / scoreInterviewer (legacy PUT endpoints): submit, then return the room. */
  async function submitScoreAndReturnRoom(auth, roomId, score) {
    await submitScore(auth, roomId, score);
    const interview = await findByRoomId(roomId);
    if (!interview) throw new ApiError('Interview room not found', 404);
    return interviewJson(interview);
  }

  async function getInterviewHistory(auth) {
    const user = await userService.getLoggedInUser(auth);
    let list;
    if (ci(user.role, 'interviewer')) {
      list = await InterviewRoom.find({ interviewerId: String(user._id), status: 'COMPLETED' }).sort({ createdAt: -1 }).lean();
    } else if (ci(user.role, 'candidate')) {
      list = await InterviewRoom.find({ candidateId: String(user._id), status: 'COMPLETED' }).sort({ createdAt: -1 }).lean();
    } else {
      throw badRequest('Invalid user role');
    }
    return list.map(interviewJson);
  }

  /** Used by the STOMP code controller to persist the latest snapshot. */
  async function updateCodeSnapshot(roomId, code, language) {
    const interview = await findByRoomId(roomId);
    if (!interview) throw badRequest('Interview room not found');

    const lang = normalizeLanguage(!blank(language) ? language : interview.language);
    const codes = interview.codes && typeof interview.codes === 'object' ? { ...interview.codes } : {};
    let currentCode;
    const set = { language: lang, updatedAt: new Date() };

    if (code !== null && code !== undefined) {
      codes[lang] = code;
      currentCode = code;
      set[`codes.${lang}`] = code;
    } else {
      const existing = codes[lang];
      if (existing !== undefined && existing !== null && String(existing).trim() !== '') {
        currentCode = existing;
      } else {
        currentCode = getDefaultTemplate(lang);
        codes[lang] = currentCode;
        set[`codes.${lang}`] = currentCode;
      }
    }
    set.currentCode = currentCode;
    if (!interview.codes || typeof interview.codes !== 'object') {
      // ensure the map exists before addressing sub-keys
      await InterviewRoom.updateOne({ _id: interview._id }, { $set: { codes: {} } });
    }
    await InterviewRoom.updateOne({ _id: interview._id }, { $set: set });
    return { ...interview, ...set, codes };
  }

  async function getCodeSnapshot(auth, roomId) {
    const user = await userService.getLoggedInUser(auth);
    const interview = await findByRoomId(roomId);
    if (!interview) throw new ApiError('Interview room not found', 404);

    const uid = String(user._id);
    let authorized = false;
    if (ci(user.role, 'interviewer')) authorized = uid === interview.interviewerId;
    else if (ci(user.role, 'candidate')) authorized = uid === interview.candidateId;
    if (!authorized) throw new ApiError('You are not authorized to access this interview room', 403);

    const currentLang = normalizeLanguage(interview.language);
    const codes = interview.codes && typeof interview.codes === 'object' ? interview.codes : null;
    let currentCode = interview.currentCode;
    if (blank(currentCode)) {
      currentCode = codes && Object.prototype.hasOwnProperty.call(codes, currentLang)
        ? codes[currentLang]
        : getDefaultTemplate(currentLang);
    }
    const snapshot = { roomId: interview.roomId, currentCode, language: currentLang };
    if (codes) {
      for (const [k, v] of Object.entries(codes)) {
        if (k !== null && v !== null && v !== undefined) snapshot['code_' + normalizeLanguage(k)] = v;
      }
    }
    return snapshot;
  }

  async function runCode(auth, roomId, request) {
    if (blank(roomId)) throw badRequest('Room ID is required');
    if (!request) throw badRequest('Request body is required');
    if (blank(request.language)) throw badRequest('Programming language is required');
    if (blank(request.code)) throw badRequest('Source code is required');

    const interview = await findByRoomId(roomId);
    if (!interview) throw new ApiError('Interview room not found', 404);
    if (!ci(interview.status, 'ACTIVE')) throw new ApiError('Interview room is not active', 400);

    const user = await userService.getLoggedInUser(auth);
    const uid = String(user._id);
    if (uid !== interview.interviewerId && uid !== interview.candidateId) {
      throw new ApiError('You are not authorized to access this interview room', 403);
    }

    const normalized = normalizeLanguage(String(request.language));
    let compiler;
    if (ci(normalized, 'Java')) compiler = 'openjdk-25';
    else if (ci(normalized, 'Python')) compiler = 'python-3.14';
    else if (ci(normalized, 'C++')) compiler = 'g++-15';
    else throw badRequest(`Unsupported language: ${request.language}`);

    let code = String(request.code);
    if (ci(normalized, 'Java')) code = normalizeJavaExecutionSource(code);

    try {
      const res = await onlineCompilerClient.execute({
        compiler,
        code,
        input: request.input !== undefined && request.input !== null ? String(request.input) : '',
      });
      if (!res) return { status: 'ERROR', output: null, error: 'No response received from compiler service', exitCode: null, executionTime: null, memory: null };
      return {
        status: res.status,
        output: res.output,
        error: res.error,
        exitCode: res.exitCode,
        executionTime: res.executionTime,
        memory: res.memory,
      };
    } catch (ex) {
      const base = { status: 'ERROR', output: null, exitCode: null, executionTime: null, memory: null };
      if (ex instanceof RestClientError) {
        return { ...base, error: `Compiler service communication error: ${ex.message || 'Unable to reach compiler service'}` };
      }
      return { ...base, error: `Execution failed: ${ex.message || 'Compiler service unavailable'}` };
    }
  }

  return {
    createInterview,
    getCurrentRooms,
    getInterviewByRoomId,
    startInterview,
    joinInterview,
    finishInterview,
    submitScore,
    getInterviewScores,
    getScoresGivenByCurrentUser,
    getScoresReceivedByCurrentUser,
    submitScoreAndReturnRoom,
    getInterviewHistory,
    updateCodeSnapshot,
    getCodeSnapshot,
    runCode,
    findByRoomId,
  };
}

module.exports = { createInterviewService, toInteger };
