'use strict';

const mongoose = require('mongoose');
const logger = require('../utils/logger');

mongoose.set('strictQuery', true);
// Spring never created indexes implicitly (auto-index-creation=false); indexes are ensured explicitly below.
mongoose.set('autoIndex', false);

async function connectDatabase(uri) {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  } catch (err) {
    logger.error(`MongoDB connection failed: ${err.message}`);
    throw err;
  }
  mongoose.connection.on('error', (e) => logger.error(`MongoDB error: ${e.message}`));
  mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
  logger.info(`Connected to MongoDB database "${mongoose.connection.name}"`);
}

/** Port of MongoIndexConfig (plus the @CompoundIndex declared on InterviewScore). Non-fatal. */
async function ensureIndexes() {
  const db = mongoose.connection.db;
  const specs = [
    ['interviews', { userId: 1, createdAt: -1 }, {}],
    ['interviews', { candidateId: 1, status: 1 }, {}],
    ['question_submissions', { userId: 1, status: 1 }, {}],
    ['interview_scores', { recipientUserId: 1, scorerRole: 1 }, {}],
    ['users', { email: 1 }, {}],
    ['questions', { difficulty: 1 }, {}],
  ];
  try {
    for (const [coll, keys, opts] of specs) {
      await db.collection(coll).createIndex(keys, opts);
    }
    logger.info('MongoDB secondary indexes verified/created successfully.');
  } catch (e) {
    logger.warn(`Non-fatal: Could not ensure Mongo indexes: ${e.message}`);
  }
  try {
    await db.collection('interview_scores').createIndex(
      { interviewId: 1, scorerUserId: 1, recipientUserId: 1 },
      { name: 'interview_scorer_recipient_idx', unique: true }
    );
  } catch (e) {
    logger.warn(`Non-fatal: Could not ensure unique score index: ${e.message}`);
  }
}

async function disconnectDatabase() {
  await mongoose.disconnect();
}

module.exports = { connectDatabase, ensureIndexes, disconnectDatabase };
