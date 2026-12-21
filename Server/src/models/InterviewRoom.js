'use strict';
const { Schema, model } = require('mongoose');

// collection: interview_rooms  (Spring: interview.model.Interview)
const schema = new Schema(
  {
    roomId: String,
    title: String,
    targetRole: String,
    interviewType: String,
    interviewerId: String,
    candidateId: String,
    candidateEmail: String,
    observerId: String,
    candidateNotes: String,
    status: String,
    createdAt: Date,
    startedAt: Date,
    candidateJoinedAt: Date,
    endedAt: Date,
    updatedAt: Date,
    candidateScore: Number,
    interviewerScore: Number,
    currentCode: String,
    language: String,
    codes: { type: Schema.Types.Mixed },
  },
  { collection: 'interview_rooms', versionKey: false, minimize: false, timestamps: false }
);

module.exports = model('InterviewRoom', schema);
