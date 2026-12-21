'use strict';

/**
 * Ports of the @MessageMapping controllers (chat, code, presence, whiteboard, WebRTC signalling).
 * Each handler validates the caller, builds the outgoing message and returns it; the STOMP server
 * publishes it to the matching /topic destination (the old @SendTo).
 * A thrown error means: log and drop the message (Spring's behaviour for @MessageMapping failures).
 */
const crypto = require('crypto');
const { InterviewRoom } = require('../models');
const { instantString } = require('../utils/dates');
const { normalizeSocketLanguage } = require('../services/languages');
const logger = require('../utils/logger');

const ci = (a, b) => typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
const blank = (s) => s === null || s === undefined || String(s).trim() === '';

// ---- Jackson-like payload coercion ----
function bad(field) {
  return new Error(`Cannot deserialize payload field '${field}'`);
}
function asString(v, field) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  throw bad(field);
}
function asInteger(v, field) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Math.trunc(Number(v));
  throw bad(field);
}
function asDouble(v, field) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  throw bad(field);
}
function asBoolean(v, field) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  throw bad(field);
}
function payloadObject(p) {
  if (p === null || p === undefined) return null;
  if (typeof p !== 'object' || Array.isArray(p)) throw new Error('Payload must be a JSON object');
  return p;
}

function createMessageHandlers({ userService, interviewService, notificationService }) {
  async function loadContext(principal, roomId, { requireActive = true } = {}) {
    if (!principal) throw new Error('WebSocket authentication is missing');
    const user = await userService.getUserByEmail(principal.email);
    const interview = await InterviewRoom.findOne({ roomId }).lean();
    if (!interview) throw new Error('Interview room not found');
    if (requireActive && !ci(interview.status, 'ACTIVE')) throw new Error('Interview is not active');
    return { user, interview };
  }

  /** interviewer or candidate of this room (observer is not allowed to send content) */
  function isParticipant(user, interview) {
    const uid = String(user._id);
    if (ci(user.role, 'interviewer')) return uid === interview.interviewerId;
    if (ci(user.role, 'candidate')) return uid === interview.candidateId;
    return false;
  }
  function requireParticipant(user, interview) {
    if (!isParticipant(user, interview)) throw new Error('You are not authorized for this interview room');
  }
  const assertRoomId = (roomId) => {
    if (blank(roomId)) throw new Error('Room ID must not be empty');
  };

  return {
    async chat(principal, roomId, rawPayload) {
      if (!principal) throw new Error('WebSocket authentication is missing');
      const user = await userService.getUserByEmail(principal.email);
      assertRoomId(roomId);
      const interview = await InterviewRoom.findOne({ roomId }).lean();
      if (!interview) throw new Error('Interview room not found');
      if (!ci(interview.status, 'ACTIVE')) throw new Error('Interview is not active');
      requireParticipant(user, interview);

      const message = payloadObject(rawPayload);
      const text = message ? asString(message.text, 'text') : null;
      if (text === null || text.trim() === '') throw new Error('Chat message text must not be empty');

      const senderName = blank(user.name) ? (ci(user.role, 'interviewer') ? 'Interviewer' : 'Candidate') : user.name.trim();
      logger.info(`Relaying chat message in room: ${roomId} from ${user.email} (${user.role})`);
      return {
        topic: `/topic/interview/${roomId}/chat`,
        body: {
          id: crypto.randomUUID(),
          roomId,
          senderUserId: String(user._id),
          senderName,
          senderRole: user.role ?? null,
          text: text.trim(),
          timestamp: instantString(new Date()),
        },
      };
    },

    async code(principal, roomId, rawPayload) {
      if (!principal) throw new Error('WebSocket authentication is missing');
      const user = await userService.getUserByEmail(principal.email);
      assertRoomId(roomId);
      const interview = await InterviewRoom.findOne({ roomId }).lean();
      if (!interview) throw new Error('Interview room not found');
      if (!ci(interview.status, 'ACTIVE')) throw new Error('Interview is not active');
      requireParticipant(user, interview);

      const message = payloadObject(rawPayload);
      if (!message) throw new Error('Code synchronization message payload is missing');
      const code = asString(message.code, 'code');
      const languageIn = asString(message.language, 'language');
      const cursorPosition = asInteger(message.cursorPosition, 'cursorPosition');
      if (code === null && (languageIn === null || languageIn.trim() === '')) {
        throw new Error('Code content or language must not be null');
      }
      const language = normalizeSocketLanguage(languageIn);
      await interviewService.updateCodeSnapshot(roomId, code, language);
      return {
        topic: `/topic/interview/${roomId}/code`,
        body: {
          roomId,
          senderUserId: String(user._id),
          senderRole: user.role ?? null,
          code,
          language,
          cursorPosition,
        },
      };
    },

    async join(principal, roomId) {
      const { user, interview } = await loadContext(principal, roomId);
      const uid = String(user._id);
      let authorized = false;
      if (ci(user.role, 'interviewer')) authorized = uid === interview.interviewerId;
      if (ci(user.role, 'candidate')) authorized = uid === interview.candidateId;
      if (ci(user.role, 'observer')) authorized = uid === interview.observerId;
      if (!authorized) throw new Error('You are not authorized to join this interview room');

      const presence = {
        roomId,
        userId: uid,
        role: user.role ?? null,
        name: user.name ?? null,
        event: 'JOINED',
      };
      logger.info(`User joined interview room ${roomId}: ${user.email} (${user.role})`);

      if (ci(user.role, 'candidate')) {
        if (!interview.candidateJoinedAt) {
          await InterviewRoom.updateOne({ _id: interview._id }, { $set: { candidateJoinedAt: new Date() } });
        }
        await notificationService.createAndSendNotification(
          interview.interviewerId, 'CANDIDATE_JOINED', 'Candidate Joined',
          `${user.name} has joined the interview.`, String(interview._id), interview.roomId
        );
      } else if (ci(user.role, 'interviewer')) {
        if (!interview.candidateJoinedAt) {
          await notificationService.createAndSendNotification(
            interview.candidateId, 'INTERVIEWER_WAITING', 'Interviewer is Waiting',
            'Your interviewer is waiting for you to join the interview.', String(interview._id), interview.roomId
          );
        }
      }
      return { topic: `/topic/interview/${roomId}/presence`, body: presence };
    },

    async leave(principal, roomId) {
      const { user, interview } = await loadContext(principal, roomId, { requireActive: false });
      const uid = String(user._id);
      let authorized = false;
      if (ci(user.role, 'interviewer')) authorized = uid === interview.interviewerId;
      else if (ci(user.role, 'candidate')) authorized = uid === interview.candidateId;
      else if (ci(user.role, 'observer')) authorized = uid === interview.observerId;
      if (!authorized) throw new Error('You are not authorized for this interview room');
      logger.info(`User left interview room ${roomId}: ${user.email} (${user.role})`);
      return {
        topic: `/topic/interview/${roomId}/presence`,
        body: { roomId, userId: uid, role: user.role ?? null, name: user.name ?? null, event: 'LEFT' },
      };
    },

    async whiteboard(principal, roomId, rawPayload) {
      if (!principal) throw new Error('WebSocket authentication is missing');
      const user = await userService.getUserByEmail(principal.email);
      assertRoomId(roomId);
      const interview = await InterviewRoom.findOne({ roomId }).lean();
      if (!interview) throw new Error('Interview room not found');
      if (!ci(interview.status, 'ACTIVE')) throw new Error('Interview is not active');
      requireParticipant(user, interview);

      const m = payloadObject(rawPayload);
      const typeIn = m ? asString(m.type, 'type') : null;
      if (typeIn === null || typeIn.trim() === '') throw new Error('Whiteboard operation type must not be empty');
      const type = typeIn.trim().toUpperCase();
      if (!['STROKE', 'SHAPE', 'CLEAR', 'UNDO'].includes(type)) {
        throw new Error('Unsupported whiteboard operation type: ' + type);
      }
      const id = asString(m.id, 'id');
      let points = null;
      if (m.points !== undefined && m.points !== null) {
        if (!Array.isArray(m.points)) throw bad('points');
        points = m.points.map((p) => {
          if (p === null) return null;
          if (typeof p !== 'object') throw bad('points');
          return { x: asDouble(p.x, 'x'), y: asDouble(p.y, 'y') };
        });
      }
      return {
        topic: `/topic/interview/${roomId}/whiteboard`,
        body: {
          id: id !== null && id.trim() !== '' ? id.trim() : crypto.randomUUID(),
          roomId,
          senderUserId: String(user._id),
          senderRole: user.role ?? null,
          type,
          tool: asString(m.tool, 'tool'),
          color: asString(m.color, 'color'),
          size: asInteger(m.size, 'size'),
          startX: asDouble(m.startX, 'startX'),
          startY: asDouble(m.startY, 'startY'),
          endX: asDouble(m.endX, 'endX'),
          endY: asDouble(m.endY, 'endY'),
          points,
          timestamp: instantString(new Date()),
        },
      };
    },

    async signal(principal, roomId, rawPayload) {
      const { user, interview } = await loadContext(principal, roomId);
      requireParticipant(user, interview);

      const m = payloadObject(rawPayload);
      const type = m ? asString(m.type, 'type') : null;
      const allowed = ['OFFER', 'ANSWER', 'ICE_CANDIDATE', 'RAISE_HAND', 'LOWER_HAND', 'HAND_STATE'];
      if (type === null || !allowed.includes(type.toUpperCase())) {
        throw new Error('Unsupported or missing signal type: ' + type);
      }
      const upper = type.toUpperCase();
      let raised;
      if (upper === 'RAISE_HAND') raised = true;
      else if (upper === 'LOWER_HAND') raised = false;
      else raised = asBoolean(m.raised, 'raised');

      if (upper === 'ICE_CANDIDATE') logger.debug(`Relaying WebRTC ${upper} for room: ${roomId} from ${user.role}`);
      else logger.info(`Relaying WebRTC ${upper} for room: ${roomId} from ${user.role}`);

      return {
        topic: `/topic/interview/${roomId}/signal`,
        body: {
          roomId,
          senderUserId: String(user._id),
          senderRole: user.role ?? null,
          type: upper,
          sdp: asString(m.sdp, 'sdp'),
          candidate: asString(m.candidate, 'candidate'),
          sdpMid: asString(m.sdpMid, 'sdpMid'),
          sdpMLineIndex: asInteger(m.sdpMLineIndex, 'sdpMLineIndex'),
          raised,
        },
      };
    },
  };
}

module.exports = { createMessageHandlers };
