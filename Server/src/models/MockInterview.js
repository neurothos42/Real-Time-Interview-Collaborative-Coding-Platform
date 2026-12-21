'use strict';
const { Schema, model } = require('mongoose');

const QuestionAnalysis = new Schema(
  { question: String, answer: String, feedback: String, score: Number },
  { _id: false }
);

// collection: interviews  (Spring: bot.entity.Interview - the AI mock interview)
const schema = new Schema(
  {
    userId: String,
    role: String,
    experience: String,
    difficulty: String,
    questionCount: Number,
    questions: [String],
    answers: { type: Schema.Types.Mixed },
    evaluation: new Schema(
      {
        overallScore: Number,
        technicalScore: Number,
        communicationScore: Number,
        problemSolvingScore: Number,
        confidenceScore: Number,
        strengths: [String],
        weaknesses: [String],
        improvements: [String],
        questionAnalysis: [QuestionAnalysis],
        hiringRecommendation: String,
      },
      { _id: false, minimize: false }
    ),
    createdAt: Date,
  },
  { collection: 'interviews', versionKey: false, minimize: false, timestamps: false }
);

module.exports = model('MockInterview', schema);
