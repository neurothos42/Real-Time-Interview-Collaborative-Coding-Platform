'use strict';
const { Schema, model } = require('mongoose');

const TYPES = [
  'INTERVIEW_SCHEDULED',
  'INTERVIEWER_WAITING',
  'CANDIDATE_JOINED',
  'INTERVIEW_COMPLETED',
  'INTERVIEW_SCORE_RECEIVED',
  'CANDIDATE_REVIEW_RECEIVED',
  'EVALUATION_PENDING',
];

// collection: notifications
const schema = new Schema(
  {
    recipientUserId: String,
    type: { type: String, enum: TYPES },
    title: String,
    message: String,
    relatedInterviewId: String,
    roomId: String,
    read: { type: Boolean, default: false },
    createdAt: Date,
  },
  { collection: 'notifications', versionKey: false, minimize: false, timestamps: false }
);

const Notification = model('Notification', schema);
Notification.TYPES = TYPES;
module.exports = Notification;
