import app from "./app";
import { config } from "./config";
import { startEgressProxy } from "./app/modules/download/download.guard";
import { logger } from "./utils/logger";

const start = async () => {
  await startEgressProxy();
  app.listen(config.port, () => logger.info(`Listening on port ${config.port}`));
};

start().catch((error) => {
  logger.error(error);
  process.exit(1);
});
