'use strict';

/**
 * Centralised environment configuration.
 *
 * Mirrors Spring's application.properties:
 *   server.port                 -> PORT                      (default 8080)
 *   cors.allowed-origins        -> CORS_ALLOWED_ORIGINS      (default http://localhost:5173)
 *   spring.data.mongodb.uri     -> MONGODB_URI               (required)
 *   jwt.secret                  -> JWT_SECRET                (required, >= 32 bytes)
 *   onlinecompiler.api.*        -> ONLINE_COMPILER_API_URL / ONLINE_COMPILER_API_KEY
 *   gemini.api.*                -> GEMINI_API_URL / GEMINI_API_KEY
 *   app.seed.questions.enabled  -> SEED_QUESTIONS_ENABLED    (default true)
 *   (new) WS_ENFORCE_SUBSCRIPTION_AUTH                       (default true)
 *
 * Spring loaded a local `.env` file via spring-dotenv; dotenv does the same here.
 */
require('dotenv').config();

function parseOrigins(raw) {
  const list = String(raw || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return list.length ? list : ['http://localhost:5173'];
}

function parseBool(raw, defaultValue) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return defaultValue;
  return String(raw).trim().toLowerCase() === 'true';
}

function loadConfig(env = process.env) {
  const jwtSecret = (env.JWT_SECRET || '').trim();

  return {
    nodeEnv: env.NODE_ENV || 'development',
    port: parseInt(env.PORT, 10) || 8080,
    corsAllowedOrigins: parseOrigins(env.CORS_ALLOWED_ORIGINS),
    mongodbUri: (env.MONGODB_URI || '').trim(),
    jwtSecret,
    onlineCompiler: {
      url: (env.ONLINE_COMPILER_API_URL || '').trim(),
      apiKey: env.ONLINE_COMPILER_API_KEY || '',
      timeoutMs: parseInt(env.ONLINE_COMPILER_TIMEOUT_MS, 10) || 120000,
    },
    gemini: {
      url: (env.GEMINI_API_URL || '').trim(),
      apiKey: env.GEMINI_API_KEY || '',
      model: (env.GEMINI_MODEL || '').trim(),
      timeoutMs: parseInt(env.GEMINI_TIMEOUT_MS, 10) || 120000,
    },
    seedQuestionsEnabled: parseBool(env.SEED_QUESTIONS_ENABLED, true),
    // Per-room / per-user authorization of STOMP SUBSCRIBE (set to false only to roll back to the old open behaviour).
    wsEnforceSubscriptionAuth: parseBool(env.WS_ENFORCE_SUBSCRIPTION_AUTH, true),
    datasetDir: env.DATASET_DIR
      ? env.DATASET_DIR
      : require('path').join(__dirname, '..', '..', 'data', 'problems'),
  };
}

/**
 * Fail fast on configuration that the Spring app also refused to start without.
 */
function assertRequiredConfig(config) {
  const problems = [];
  if (!config.mongodbUri) {
    problems.push('MONGODB_URI is required');
  }
  if (!config.jwtSecret) {
    problems.push('JWT_SECRET is required');
  } else if (Buffer.byteLength(config.jwtSecret, 'utf8') < 32) {
    // JJWT's Keys.hmacShaKeyFor() rejects keys shorter than 256 bits.
    problems.push('JWT_SECRET must be at least 32 bytes (256 bits) long');
  }
  if (problems.length) {
    throw new Error(`Invalid configuration: ${problems.join('; ')}`);
  }
}

const config = loadConfig();

module.exports = { config, loadConfig, assertRequiredConfig };
