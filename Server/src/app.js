'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const { authenticate } = require('./middleware/authenticate');
const { authorize } = require('./middleware/authorize');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const { buildRoutes } = require('./routes');

/**
 * Builds the Express application (no listening, no DB connection) so it can be tested in isolation.
 */
function createApp({ config, services }) {
  const app = express();

  app.disable('x-powered-by');
  // Security-sensitive path matching: /API/... must not bypass the (case-sensitive) role rules.
  app.set('case sensitive routing', true);
  app.set('trust proxy', true);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // CORS (SecurityConfig.corsConfigurationSource): configured origins, any method/header, credentials.
  app.use(
    cors({
      origin: config.corsAllowedOrigins,
      methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'HEAD'],
      credentials: true,
    })
  );

  app.use(express.json({ limit: '10mb' }));

  app.use('/api', authenticate(services.jwtUtil), authorize, buildRoutes(services));
  // Anything outside /api still goes through the same rules (default: authenticated).
  app.use(authenticate(services.jwtUtil), authorize, notFound);

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
