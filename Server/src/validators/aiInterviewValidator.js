'use strict';

/** Request validation for the AI mock-interview endpoints (equivalent of the Bean Validation DTOs). */
const { ApiError, badRequest } = require('../utils/errors');

/** Bean-validation equivalents (@NotBlank / @Min / @NotEmpty) -> 400 { message }. */
function validate(problems) {
  if (problems.length) throw new ApiError(problems.join(', '), 400);
}
const notBlank = (v) => typeof v === 'string' && v.trim() !== '';

function validateGenerate(b) {
  const p = [];
  if (!notBlank(b.role)) p.push('role is required');
  if (!notBlank(b.experience)) p.push('experience is required');
  if (!notBlank(b.difficulty)) p.push('difficulty is required');
  if (!(Number(b.questionCount) >= 1)) p.push('questionCount must be at least 1');
  validate(p);
}
function validateEvaluate(b) {
  const p = [];
  if (!notBlank(b.role)) p.push('role is required');
  if (!notBlank(b.experience)) p.push('experience is required');
  if (!notBlank(b.difficulty)) p.push('difficulty is required');
  if (!Array.isArray(b.questions) || b.questions.length === 0) p.push('questions are required');
  validate(p);
  if (b.answers !== undefined && b.answers !== null && (typeof b.answers !== 'object' || Array.isArray(b.answers))) {
    throw badRequest('JSON parse error: Cannot deserialize value of type `java.util.LinkedHashMap<java.lang.String,java.lang.String>`');
  }
}

module.exports = { validateGenerate, validateEvaluate };
