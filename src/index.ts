import { createApp } from "./api/app";
import { connectDb } from "./db/models";
import { config } from "./config";
import { logger } from "./utils/logger";

async function bootstrap(): Promise<void> {
  try {
    // ── Connect to MongoDB ────────────────────────────────────────────────────
    logger.info(`Connecting to MongoDB at ${config.mongoUri}`);
    await connectDb(config.mongoUri);
    logger.info("MongoDB connected");

    // ── Start HTTP server ─────────────────────────────────────────────────────
    const app = createApp();

    const server = app.listen(config.port, () => {
      logger.info(
        `KoinX Reconciliation Engine running on http://localhost:${config.port} [${config.nodeEnv}]`
      );
    });

    // ── Graceful shutdown ─────────────────────────────────────────────────────
    const shutdown = (signal: string) => {
      logger.info(`Received ${signal}, shutting down gracefully…`);
      server.close(() => {
        logger.info("HTTP server closed");
        process.exit(0);
      });
    };

    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  } catch (err) {
    logger.error("Failed to start server", err);
    process.exit(1);
  }
}

bootstrap();
