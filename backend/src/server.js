const app = require('./app');
const env = require('./config/env');
const { testConnection, closePool } = require('./config/db');

async function startServer() {
  try {
    await testConnection();
    console.log('[DB] PostgreSQL connection verified.');

    const server = app.listen(env.port, () => {
      console.log(`[API] RasaPOS Cloud backend running on http://localhost:${env.port} (${env.nodeEnv})`);
    });

    const shutdown = async (signal) => {
      console.log(`\n[API] Received ${signal}. Shutting down gracefully...`);
      server.close(async () => {
        await closePool();
        process.exit(0);
      });
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    console.error('[STARTUP] Failed to start server:', err.message);
    process.exit(1);
  }
}

startServer();
