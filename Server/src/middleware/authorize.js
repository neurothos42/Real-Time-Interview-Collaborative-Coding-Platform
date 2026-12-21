'use strict';

/**
 * Declarative port of SecurityConfig.securityFilterChain(). Rules are evaluated in order
 * and the first match wins - exactly like Spring Security's requestMatchers list.
 *
 *   permitAll | authenticated | hasRole(X)
 */
const { ApiError } = require('../utils/errors');

function antToRegExp(pattern) {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    if (pattern.startsWith('/**', i) && i + 3 === pattern.length) {
      re += '(?:/.*)?';
      i += 2;
    } else if (pattern.startsWith('**', i)) {
      re += '.*';
      i += 1;
    } else if (pattern[i] === '*') {
      re += '[^/]+';
    } else {
      re += pattern[i].replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp('^' + re + '$');
}

const PERMIT = { type: 'permitAll' };
const AUTHENTICATED = { type: 'authenticated' };
const role = (r) => ({ type: 'role', role: r });

const rule = (methods, patterns, access) => ({
  methods, // null = any method
  matchers: patterns.map(antToRegExp),
  access,
});

const RULES = [
  // Public APIs
  rule(null, [
    '/api/auth/register',
    '/api/auth/login',
    '/api/auth/register-candidate',
    '/api/auth/login-candidate',
    '/api/auth/register-interviewer',
    '/api/auth/login-interviewer',
    '/api/auth/test',
  ], PERMIT),

  // AI MOCK APIs
  rule(null, ['/api/interview/**'], AUTHENTICATED),
  rule(null, ['/api/history/**'], AUTHENTICATED),

  // Interviewer dashboard APIs
  rule(null, ['/api/interviewer/**'], role('INTERVIEWER')),

  // Mutual interview scoring (interviewer or candidate)
  rule(['POST'], ['/api/interviews/score', '/api/interviews/*/score'], AUTHENTICATED),
  rule(['GET'], ['/api/interviews/*/scores', '/api/interviews/scores/**'], AUTHENTICATED),

  // Interviewer-only
  rule(['POST'], ['/api/interviews', '/api/interviews/*/finish', '/api/interviews/*/end'], role('INTERVIEWER')),
  rule(['PUT'], ['/api/interviews/*/score/candidate'], role('INTERVIEWER')),

  // Candidate-only
  rule(['PUT'], ['/api/interviews/*/score/interviewer'], role('CANDIDATE')),

  // Other interviewer PUT / DELETE
  rule(['PUT'], ['/api/interviews/**'], role('INTERVIEWER')),
  rule(['DELETE'], ['/api/interviews/**'], role('INTERVIEWER')),

  // WebSocket handshake (authenticated later, on STOMP CONNECT)
  rule(null, ['/ws/**'], PERMIT),

  // Everything else
  rule(null, ['/**'], AUTHENTICATED),
];

function normalisePath(p) {
  return p.length > 1 && p.endsWith('/') ? p.replace(/\/+$/, '') : p;
}

function authorize(req, res, next) {
  // CORS preflight is answered by the cors middleware before this point.
  const path = normalisePath(req.baseUrl + req.path); // full path, even when mounted under /api
  const method = req.method.toUpperCase();

  for (const r of RULES) {
    if (r.methods && !r.methods.includes(method)) continue;
    if (!r.matchers.some((m) => m.test(path))) continue;

    if (r.access.type === 'permitAll') return next();
    // Spring returned 403 for anonymous requests (no authentication entry point configured).
    if (!req.auth) return next(new ApiError('Access Denied', 403));
    if (r.access.type === 'role' && !req.auth.authorities.includes('ROLE_' + r.access.role)) {
      return next(new ApiError('Access Denied', 403));
    }
    return next();
  }
  return next(new ApiError('Access Denied', 403));
}

module.exports = { authorize, RULES, antToRegExp };
