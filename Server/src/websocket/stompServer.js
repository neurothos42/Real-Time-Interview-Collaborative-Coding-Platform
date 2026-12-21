'use strict';

/**
 * STOMP-over-WebSocket server at /ws (replaces Spring's @EnableWebSocketMessageBroker):
 *
 *   - raw WebSocket endpoint (no SockJS), allowed-origin patterns from CORS_ALLOWED_ORIGINS
 *   - JWT authentication on STOMP CONNECT (Authorization: Bearer <token>)
 *   - simple in-memory broker for /topic/** (SUBSCRIBE is authorized per room / per user, see subscriptionAuth.js)
 *   - application destinations under /app (see messageHandlers.js)
 */
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const broker = require('./broker');
const { StompParser, StompParseError, serializeFrame } = require('./stompFrame');
const { createMessageHandlers } = require('./messageHandlers');
const { createSubscriptionAuthorizer } = require('./subscriptionAuth');
const logger = require('../utils/logger');

const SERVER_HEARTBEAT_MS = 10000;
const APP_DESTINATION = /^\/app\/interview\/([^/]+)\/(chat|code|join|leave|signal|whiteboard)$/;

/** setAllowedOriginPatterns(): exact origins or patterns with '*' wildcards. */
function buildOriginMatcher(patterns) {
  const regs = patterns.map((p) => {
    const trimmed = p.trim().replace(/\/$/, '');
    if (trimmed === '*') return /^.*$/;
    const esc = trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${esc}$`, 'i');
  });
  return (origin, host) => {
    if (!origin) return true; // non-browser client
    const o = origin.replace(/\/$/, '');
    try {
      if (host && new URL(o).host.toLowerCase() === String(host).toLowerCase()) return true; // same-origin
    } catch {
      return false;
    }
    return regs.some((r) => r.test(o));
  };
}

class StompSession {
  constructor(ws, server) {
    this.id = crypto.randomUUID();
    this.ws = ws;
    this.server = server;
    this.parser = new StompParser();
    this.connected = false;
    this.principal = null; // { email, role }
    this.subscriptions = new Set();
    this.queue = Promise.resolve();
    this.heartbeatTimer = null;
    this.watchdogTimer = null;
    this.lastReceived = Date.now();
    this.closed = false;
  }

  rawSend(text) {
    if (this.ws.readyState === 1) this.ws.send(text);
  }

  sendFrame(command, headers, body) {
    this.rawSend(serializeFrame(command, headers, body));
  }

  /** Called by the broker. */
  sendMessage(subscriptionId, destination, body, messageId) {
    this.sendFrame(
      'MESSAGE',
      {
        subscription: subscriptionId,
        'message-id': messageId,
        destination,
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body, 'utf8'),
      },
      body
    );
  }

  sendError(message, receiptId) {
    const headers = { message, 'content-type': 'text/plain', 'content-length': Buffer.byteLength(message) };
    if (receiptId) headers['receipt-id'] = receiptId;
    this.sendFrame('ERROR', headers, message);
  }

  fail(message, receiptId) {
    this.sendError(message, receiptId);
    this.close();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this.heartbeatTimer);
    clearInterval(this.watchdogTimer);
    broker.removeSession(this);
    try {
      // let the ERROR/RECEIPT frame flush first
      setImmediate(() => this.ws.close());
    } catch {
      /* ignore */
    }
  }

  onData(buffer) {
    this.lastReceived = Date.now();
    let frames;
    try {
      frames = this.parser.feed(buffer);
    } catch (e) {
      if (e instanceof StompParseError) return this.fail(e.message);
      throw e;
    }
    for (const frame of frames) {
      // Frames are processed strictly in arrival order for this session.
      this.queue = this.queue.then(() => this.handleFrame(frame)).catch((e) => {
        logger.error(`Unhandled STOMP processing error (session ${this.id}): ${e && e.stack ? e.stack : e}`);
      });
    }
  }

  receipt(frame) {
    if (frame.headers.receipt) this.sendFrame('RECEIPT', { 'receipt-id': frame.headers.receipt });
  }

  async handleFrame(frame) {
    if (this.closed) return;
    const { command, headers } = frame;

    if (command === 'CONNECT' || command === 'STOMP') return this.handleConnect(frame);
    if (!this.connected) return this.fail('You must first send a CONNECT frame', headers.receipt);

    switch (command) {
      case 'SUBSCRIBE': {
        if (!headers.destination || !headers.id) {
          return this.fail('SUBSCRIBE requires destination and id headers', headers.receipt);
        }
        // The simple broker only serves /topic; other destinations are accepted but never receive anything.
        if (headers.destination.startsWith('/topic')) {
          if (this.server.authorizeSubscription) {
            let verdict;
            try {
              verdict = await this.server.authorizeSubscription(this.principal, headers.destination);
            } catch (e) {
              logger.error(`Subscription authorization failed for ${this.principal.email}: ${e.message}`);
              return this.fail('Unable to authorize subscription', headers.receipt);
            }
            if (!verdict.ok) {
              logger.warn(`Subscription denied for ${this.principal.email} to ${headers.destination}: ${verdict.reason}`);
              return this.fail(`Subscription to ${headers.destination} is not permitted`, headers.receipt);
            }
          }
          broker.subscribe(this, headers.id, headers.destination);
          this.subscriptions.add(headers.id);
        }
        return this.receipt(frame);
      }
      case 'UNSUBSCRIBE': {
        if (!headers.id) return this.fail('UNSUBSCRIBE requires an id header', headers.receipt);
        broker.unsubscribe(this, headers.id);
        this.subscriptions.delete(headers.id);
        return this.receipt(frame);
      }
      case 'SEND': {
        if (!headers.destination) return this.fail('SEND requires a destination header', headers.receipt);
        await this.handleSend(frame);
        return this.receipt(frame);
      }
      case 'DISCONNECT': {
        this.receipt(frame);
        return this.close();
      }
      case 'ACK':
      case 'NACK':
      case 'BEGIN':
      case 'COMMIT':
      case 'ABORT':
        return this.receipt(frame);
      default:
        return this.fail(`Unsupported STOMP command ${command}`, headers.receipt);
    }
  }

  handleConnect(frame) {
    if (this.connected) return this.fail('Already connected');
    const { headers } = frame;
    const authorization = headers.Authorization ?? headers.authorization;
    let claims = null;
    try {
      if (!authorization || !authorization.startsWith('Bearer ')) throw new Error('Missing Authorization token');
      claims = this.server.jwtUtil.parseToken(authorization.substring(7));
      if (!claims || typeof claims.role !== 'string' || !claims.sub) throw new Error('Invalid or expired token');
    } catch (e) {
      logger.warn(`STOMP CONNECT rejected: ${e.message}`);
      return this.fail(e.message);
    }
    this.principal = { email: claims.sub, role: claims.role };
    this.connected = true;

    // heart-beat negotiation (STOMP 1.2 section on heart-beating)
    let cx = 0;
    let cy = 0;
    if (headers['heart-beat']) {
      const m = /^(\d+),(\d+)$/.exec(headers['heart-beat'].trim());
      if (m) {
        cx = parseInt(m[1], 10);
        cy = parseInt(m[2], 10);
      }
    }
    const sendEvery = cy > 0 && SERVER_HEARTBEAT_MS > 0 ? Math.max(SERVER_HEARTBEAT_MS, cy) : 0;
    const expectEvery = cx > 0 && SERVER_HEARTBEAT_MS > 0 ? Math.max(SERVER_HEARTBEAT_MS, cx) : 0;

    this.sendFrame('CONNECTED', {
      version: '1.2',
      'heart-beat': `${sendEvery ? SERVER_HEARTBEAT_MS : 0},${expectEvery ? SERVER_HEARTBEAT_MS : 0}`,
      'user-name': claims.sub,
    });
    if (sendEvery) this.heartbeatTimer = setInterval(() => this.rawSend('\n'), sendEvery);
    if (expectEvery) {
      this.watchdogTimer = setInterval(() => {
        if (Date.now() - this.lastReceived > expectEvery * 3) {
          logger.info(`STOMP session ${this.id} timed out (no heart-beat)`);
          this.ws.terminate();
        }
      }, expectEvery);
    }
    logger.info(`WebSocket connection authenticated for user: ${claims.sub}`);
  }

  async handleSend(frame) {
    const { destination } = frame.headers;
    const m = APP_DESTINATION.exec(destination);
    if (!m) {
      // Client-originated SEND straight to /topic/** is NOT relayed (it would let any user forge server events).
      logger.debug(`No handler for SEND to ${destination}`);
      return;
    }
    const [, roomId, kind] = m;
    let payload;
    try {
      payload = frame.body && frame.body.trim() !== '' ? JSON.parse(frame.body) : null;
    } catch (e) {
      logger.error(`Unhandled exception from message handler ${destination}: invalid JSON payload`);
      return;
    }
    try {
      const out = await this.server.handlers[kind](this.principal, roomId, payload);
      if (out) broker.convertAndSend(out.topic, out.body);
    } catch (e) {
      // Same as Spring: an unhandled @MessageMapping exception is logged and the message dropped.
      logger.error(`Unhandled exception from message handler ${destination}: ${e.message}`);
    }
  }
}

/**
 * Attach the STOMP endpoint to an http.Server.
 * @returns {{ close: () => Promise<void>, sessions: Set<StompSession> }}
 */
function attachStompServer(httpServer, { jwtUtil, allowedOrigins, services, enforceSubscriptionAuth = true }) {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
    handleProtocols: (protocols) => {
      const offered = [...protocols];
      for (const p of ['v12.stomp', 'v11.stomp', 'v10.stomp']) if (offered.includes(p)) return p;
      return offered.find((p) => p.toLowerCase().includes('stomp')) || false;
    },
  });
  const originAllowed = buildOriginMatcher(allowedOrigins);
  const sessions = new Set();
  const server = {
    jwtUtil,
    handlers: createMessageHandlers(services),
    authorizeSubscription: enforceSubscriptionAuth ? createSubscriptionAuthorizer(services) : null,
  };
  if (!enforceSubscriptionAuth) logger.warn('WS_ENFORCE_SUBSCRIPTION_AUTH=false: any authenticated user may subscribe to any /topic destination');

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      pathname = '';
    }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    if (!originAllowed(req.headers.origin, req.headers.host)) {
      logger.warn(`Rejected WebSocket handshake from origin ${req.headers.origin}`);
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = new StompSession(ws, server);
      sessions.add(session);
      ws.on('message', (data) => {
        try {
          session.onData(Buffer.isBuffer(data) ? data : Buffer.concat(Array.isArray(data) ? data : [Buffer.from(data)]));
        } catch (e) {
          logger.error(`STOMP session error: ${e.message}`);
          session.fail('Internal error');
        }
      });
      ws.on('close', () => {
        session.closed = true;
        clearInterval(session.heartbeatTimer);
        clearInterval(session.watchdogTimer);
        broker.removeSession(session);
        sessions.delete(session);
      });
      ws.on('error', (e) => logger.warn(`WebSocket error (session ${session.id}): ${e.message}`));
    });
  });

  return {
    sessions,
    close: () =>
      new Promise((resolve) => {
        for (const s of sessions) s.ws.terminate();
        wss.close(() => resolve());
      }),
  };
}

module.exports = { attachStompServer, buildOriginMatcher, StompSession };
