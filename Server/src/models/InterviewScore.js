'use strict';
const { Schema, model } = require('mongoose');

// collection: interview_scores
const schema = new Schema(
  {
    interviewId: String,
    roomId: String,
    scorerUserId: String,
    scorerRole: String,
    recipientUserId: String,
    recipientRole: String,
    score: Number,
    createdAt: Date,
    updatedAt: Date,
  },
  { collection: 'interview_scores', versionKey: false, minimize: false, timestamps: false }
);

module.exports = model('InterviewScore', schema);
