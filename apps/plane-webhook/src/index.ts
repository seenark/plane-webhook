import { env } from "@plane-webhook/env/plane-webhook";
import { createPlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { createOmpPlaneWebhookRunner } from "@plane-webhook/omp";
import { createPlaneWebhookApp } from "./app";

const store = env.PLANE_WEBHOOK_READ_PROJECT_PAGES
  ? (() => {
      if (!env.PLANE_POSTGRES_DATABASE_URL) {
        throw new Error(
          "PLANE_POSTGRES_DATABASE_URL is required when PLANE_WEBHOOK_READ_PROJECT_PAGES=true"
        );
      }

      return createPlaneProjectPagesStore({
        connectionString: env.PLANE_POSTGRES_DATABASE_URL,
      });
    })()
  : undefined;

const ompRunner = createOmpPlaneWebhookRunner({
  cwd: process.cwd(),
});

let isShuttingDown = false;

const closeStoreAndExit = async (): Promise<void> => {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  await store?.close();
  process.exit(0);
};

const handleShutdownSignal = (): void => {
  closeStoreAndExit().catch((error: unknown) => {
    throw error;
  });
};

process.on("SIGINT", handleShutdownSignal);
process.on("SIGTERM", handleShutdownSignal);

const app = createPlaneWebhookApp({
  secret: env.PLANE_WEBHOOK_SECRET,
  logPayloads: env.PLANE_WEBHOOK_LOG_PAYLOADS,
  projectPagesStore: store,
  ompRunner,
});

app.listen(
  {
    hostname: env.PLANE_WEBHOOK_HOST,
    port: env.PLANE_WEBHOOK_PORT,
  },
  () => {
    process.stdout.write(
      `Plane webhook receiver listening on http://${env.PLANE_WEBHOOK_HOST}:${env.PLANE_WEBHOOK_PORT}\n`
    );
  }
);
