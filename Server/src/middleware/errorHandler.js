'use strict';

const { ApiError } = require('../utils/errors');
const logger = require('../utils/logger');

/** 404 for unmatched routes. */
function notFound(req, _res, next) {
  next(new ApiError(`No endpoint ${req.method} ${req.path}`, 404));
}

/**
 * Centralised error handler (port of GlobalExceptionHandler).
 * Always responds with `{ "message": "..." }`, which is what the React client reads.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  if (res.headersSent) return;

  if (err instanceof ApiError) {
    if (err.status >= 500) logger.error(`${req.method} ${req.originalUrl} -> ${err.status}: ${err.message}`);
    return res.status(err.status).json({ message: err.message });
  }
  // express.json() failures (malformed body / payload too large)
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Malformed JSON request body' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ message: 'Request body too large' });
  }
  if (err && err.name === 'CastError') {
    return res.status(400).json({ message: 'Invalid request parameter' });
  }

  logger.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, err);
  return res.status(500).json({ message: 'Internal server error' });
}

module.exports = { notFound, errorHandler };
