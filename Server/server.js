'use strict';

const http = require('http');
const { config, assertRequiredConfig } = require('./src/config/env');
const { connectDatabase, ensureIndexes, disconnectDatabase } = require('./src/config/db');
const { createContainer } = require('./src/container');
const { createApp } = require('./src/app');
const { attachStompServer } = require('./src/websocket/stompServer');
const { seedQuestions } = require('./src/services/questionSeeder');
const { providerWarnings } = require('./src/services/providerUrls');
const logger = require('./src/utils/logger');

async function main() {
  assertRequiredConfig(config);

  await connectDatabase(config.mongodbUri);
  await ensureIndexes();
  await seedQuestions({ enabled: config.seedQuestionsEnabled, datasetDir: config.datasetDir });

  for (const w of providerWarnings(config)) logger.warn(`Provider configuration: ${w}`);

  const services = createContainer(config);
  const app = createApp({ config, services });
  const server = http.createServer(app);
  const stomp = attachStompServer(server, {
    jwtUtil: services.jwtUtil,
    allowedOrigins: config.corsAllowedOrigins,
    services,
    enforceSubscriptionAuth: config.wsEnforceSubscriptionAuth,
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, resolve);
  });
  logger.info(`Server listening on port ${config.port} (REST: /api, STOMP WebSocket: /ws)`);

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, shutting down...`);
    const force = setTimeout(() => process.exit(1), 10000);
    force.unref();
    await stomp.close();
    await new Promise((r) => server.close(r));
    await disconnectDatabase();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection:', reason));

main().catch((err) => {
  logger.error(`Failed to start server: ${err.message}`);
  process.exit(1);
});
