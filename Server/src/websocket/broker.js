'use strict';

/**
 * In-memory equivalent of Spring's simple broker for "/topic" destinations plus the
 * SimpMessagingTemplate.convertAndSend() API used by the services.
 *
 * STOMP sessions register subscriptions here; services publish through convertAndSend().
 */
const { antToRegExp } = require('../middleware/authorize');
const logger = require('../utils/logger');

class MessageBroker {
  constructor() {
    /** @type {Map<string, {session: object, subscriptionId: string, destination: string, matcher: RegExp|null}>} */
    this.subscriptions = new Map();
    this.messageSeq = 0;
  }

  static key(session, subscriptionId) {
    return `${session.id}\u0000${subscriptionId}`;
  }

  subscribe(session, subscriptionId, destination) {
    const wildcard = destination.includes('*');
    this.subscriptions.set(MessageBroker.key(session, subscriptionId), {
      session,
      subscriptionId,
      destination,
      matcher: wildcard ? antToRegExp(destination) : null,
    });
  }

  unsubscribe(session, subscriptionId) {
    this.subscriptions.delete(MessageBroker.key(session, subscriptionId));
  }

  removeSession(session) {
    for (const [k, sub] of this.subscriptions) {
      if (sub.session === session) this.subscriptions.delete(k);
    }
  }

  /** Publish a JSON payload to every subscriber of `destination`. */
  convertAndSend(destination, payload) {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    let delivered = 0;
    for (const sub of this.subscriptions.values()) {
      const hit = sub.matcher ? sub.matcher.test(destination) : sub.destination === destination;
      if (!hit) continue;
      try {
        sub.session.sendMessage(sub.subscriptionId, destination, body, `msg-${++this.messageSeq}`);
        delivered++;
      } catch (e) {
        logger.warn(`Failed to deliver message to session ${sub.session.id}: ${e.message}`);
      }
    }
    return delivered;
  }

  get subscriptionCount() {
    return this.subscriptions.size;
  }
}

module.exports = new MessageBroker();
module.exports.MessageBroker = MessageBroker;
