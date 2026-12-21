'use strict';

/**
 * Equivalent of Spring's ApiException(message, HttpStatus).
 */
class ApiError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

/**
 * Equivalent of throwing a bare `RuntimeException(message)` in the Spring code.
 * GlobalExceptionHandler mapped those to HTTP 400 { message }.
 */
const badRequest = (message) => new ApiError(message, 400);

module.exports = { ApiError, badRequest };
