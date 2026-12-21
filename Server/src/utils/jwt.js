'use strict';
const jwt = require('jsonwebtoken');

/**
 * Port of JwtUtil. jjwt's Keys.hmacShaKeyFor(secretBytes) chooses the HMAC algorithm by key
 * length (>=64 bytes HS512, >=48 HS384, else HS256); we do the same so tokens issued by the
 * old Spring backend remain valid and vice versa.
 */
function createJwtUtil(secret) {
  const trimmed = (secret || '').trim();
  if (!trimmed) throw new Error('JWT secret is not configured');
  const bytes = Buffer.byteLength(trimmed, 'utf8');
  if (bytes < 32) throw new Error('JWT secret must be at least 256 bits (32 bytes)');
  const algorithm = bytes >= 64 ? 'HS512' : bytes >= 48 ? 'HS384' : 'HS256';

  function generateToken(email, role, userId, name) {
    const payload = { role };
    if (userId && String(userId).trim()) payload.userId = String(userId).trim();
    if (name && String(name).trim()) payload.name = String(name).trim();
    return jwt.sign(payload, trimmed, {
      algorithm,
      subject: email,
      expiresIn: 24 * 60 * 60,
      noTimestamp: false,
      header: { alg: algorithm },
    });
  }

  /** Returns the claims, or null when the token is missing/invalid/expired. */
  function parseToken(token) {
    try {
      return jwt.verify(token, trimmed, { algorithms: [algorithm] });
    } catch {
      return null;
    }
  }

  const validateToken = (token) => parseToken(token) !== null;
  const extractEmail = (token) => parseToken(token)?.sub ?? null;
  const extractRole = (token) => parseToken(token)?.role ?? null;

  return { generateToken, parseToken, validateToken, extractEmail, extractRole, algorithm };
}

module.exports = { createJwtUtil };
