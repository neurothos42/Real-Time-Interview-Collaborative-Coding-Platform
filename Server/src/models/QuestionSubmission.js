'use strict';
const { Schema, model } = require('mongoose');

// collection: question_submissions
const schema = new Schema(
  {
    userId: String,
    questionId: String,
    language: String,
    code: String,
    status: { type: String, enum: ['ATTEMPTED', 'SOLVED'] },
    passedTestCases: Number,
    totalTestCases: Number,
    runtime: String,
    memory: String,
    submittedAt: Date,
    codingTimeSeconds: { type: Number, default: 0 },
  },
  { collection: 'question_submissions', versionKey: false, minimize: false }
);

module.exports = model('QuestionSubmission', schema);
