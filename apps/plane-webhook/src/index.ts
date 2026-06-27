import { env } from "@plane-webhook/env/plane-webhook";
import { createPlaneWebhookApp } from "./app";

const app = createPlaneWebhookApp({
  secret: env.PLANE_WEBHOOK_SECRET,
  logPayloads: env.PLANE_WEBHOOK_LOG_PAYLOADS,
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
