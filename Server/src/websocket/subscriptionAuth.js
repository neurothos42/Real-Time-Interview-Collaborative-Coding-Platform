'use strict';

/**
 * Authorization for STOMP SUBSCRIBE (the Spring backend had none: any authenticated user could
 * listen to any room or to another user's notifications).
 *
 * Allowed destinations - exactly the ones the React client subscribes to:
 *   /topic/notifications/{userId}                          -> only that user
 *   /topic/interview/{roomId}/{chat|code|presence|signal|whiteboard|events}
 *                                                          -> the room's interviewer, candidate or observer
 * Everything else under /topic (unknown topics, wildcards such as /topic/**) is refused.
 * Identity is resolved from the JWT subject (e-mail) exactly like the SEND handlers do.
 */
const { InterviewRoom } = require('../models');

const NOTIFICATIONS = /^\/topic\/notifications\/([^/*]+)$/;
const ROOM_TOPIC = /^\/topic\/interview\/([^/*]+)\/(chat|code|presence|signal|whiteboard|events)$/;

function createSubscriptionAuthorizer({ userService }) {
  /** @returns {Promise<{ok: boolean, reason?: string}>} */
  return async function authorizeSubscription(principal, destination) {
    if (!principal) return { ok: false, reason: 'not authenticated' };

    const n = NOTIFICATIONS.exec(destination);
    const r = n ? null : ROOM_TOPIC.exec(destination);
    if (!n && !r) return { ok: false, reason: 'unknown or wildcard destination' };

    const user = await userService.findByEmail(principal.email);
    if (!user) return { ok: false, reason: 'user not found' };
    const uid = String(user._id);

    if (n) return n[1] === uid ? { ok: true } : { ok: false, reason: "another user's notification channel" };

    const room = await InterviewRoom.findOne({ roomId: r[1] }, { interviewerId: 1, candidateId: 1, observerId: 1 }).lean();
    if (!room) return { ok: false, reason: 'room not found' };
    const member = [room.interviewerId, room.candidateId, room.observerId].filter(Boolean).includes(uid);
    return member ? { ok: true } : { ok: false, reason: 'not a participant of this room' };
  };
}

module.exports = { createSubscriptionAuthorizer };
