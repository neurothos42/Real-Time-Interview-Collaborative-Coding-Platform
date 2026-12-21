'use strict';

/**
 * Port of JwtFilter: read `Authorization: Bearer <jwt>`; if the token is valid attach
 * req.auth = { email, role }. Invalid/absent tokens simply leave the request anonymous
 * (the authorization table decides whether that is acceptable).
 */
function authenticate(jwtUtil) {
  return (req, _res, next) => {
    const header = req.get('Authorization');
    if (header && header.startsWith('Bearer ')) {
      const claims = jwtUtil.parseToken(header.substring(7));
      if (claims && typeof claims.role === 'string' && claims.sub) {
        req.auth = {
          email: claims.sub,
          role: claims.role.toUpperCase(),
          authorities: ['ROLE_' + claims.role.toUpperCase()],
        };
      }
    }
    next();
  };
}

module.exports = { authenticate };
