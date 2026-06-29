import { env } from "@plane-webhook/env/plane-webhook";
import { createOmpPlaneWebhookRunner } from "@plane-webhook/omp";
import {
  createPlaneApiClient,
  createPlaneOmpTools,
} from "@plane-webhook/omp/plane-tools";
import { createPlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { createPlaneWebhookApp } from "./app";
import { createOmpWorkerStore } from "./omp-workers";

const hasPlaneApiBaseUrl = env.PLANE_API_BASE_URL !== undefined;
const hasPlaneApiKey = env.PLANE_API_KEY !== undefined;

if (hasPlaneApiBaseUrl !== hasPlaneApiKey) {
  throw new Error("PLANE_API_BASE_URL and PLANE_API_KEY must be set together");
}

const store = env.PLANE_POSTGRES_DATABASE_URL
  ? createPlaneProjectPagesStore({
      connectionString: env.PLANE_POSTGRES_DATABASE_URL,
    })
  : undefined;

if (env.PLANE_WEBHOOK_READ_PROJECT_PAGES && !store) {
  throw new Error(
    "PLANE_POSTGRES_DATABASE_URL is required when PLANE_WEBHOOK_READ_PROJECT_PAGES=true"
  );
}

const apiClient =
  env.PLANE_API_BASE_URL && env.PLANE_API_KEY
    ? createPlaneApiClient({
        baseUrl: env.PLANE_API_BASE_URL,
        apiKey: env.PLANE_API_KEY,
      })
    : undefined;

const planeTools = createPlaneOmpTools({
  apiClient,
  projectPagesStore: store,
});

const ompRunner = createOmpPlaneWebhookRunner({
  cwd: process.cwd(),
  customTools: planeTools,
});

const ompWorkerStore = createOmpWorkerStore();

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
  projectPagesStore: env.PLANE_WEBHOOK_READ_PROJECT_PAGES ? store : undefined,
  ompRunner,
  ompWorkerStore,
  uiOrigin: env.PLANE_WEBHOOK_UI_ORIGIN,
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
