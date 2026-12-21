'use strict';
const { Schema, model } = require('mongoose');

const TestCase = new Schema(
  { input: String, arguments: [String], expectedOutput: String, hidden: Boolean },
  { _id: false }
);
const Example = new Schema({ input: String, output: String, explanation: String }, { _id: false });

// collection: questions
const schema = new Schema(
  {
    externalProblemId: String,
    slug: String,
    title: String,
    description: String,
    category: String,
    difficulty: { type: String, enum: ['EASY', 'MEDIUM', 'HARD'] },
    estimatedTime: Number,
    tags: [String],
    constraints: [String],
    examples: [Example],
    starterCode: new Schema(
      { java: String, python: String, cpp: String, javascript: String },
      { _id: false }
    ),
    executionMetadata: new Schema(
      {
        className: String,
        methodName: String,
        returnType: String,
        parameterTypes: [String],
        parameterNames: [String],
      },
      { _id: false }
    ),
    testCases: [TestCase],
  },
  { collection: 'questions', versionKey: false, minimize: false }
);

module.exports = model('Question', schema);
