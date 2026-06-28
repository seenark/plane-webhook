import type { PlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { Elysia } from "elysia";
import { readVerifiedPlaneWebhookRequest } from "./plane";
import { maybeReadProjectPagesForIssueWebhook } from "./project-pages";
import { createPlaneWebhookReceivedRecord, writeJsonLog } from "./webhook-log";

export interface PlaneWebhookAppOptions {
  logPayloads?: boolean;
  projectPagesStore?: PlaneProjectPagesStore;
  secret: string;
}

export const createPlaneWebhookApp = (options: PlaneWebhookAppOptions) =>
  new Elysia()
    .get("/", () => ({ ok: true, service: "plane-webhook-receiver" }))
    .post(
      "/webhooks/plane",
      async ({ request, status }) => {
        const verifiedRequest = await readVerifiedPlaneWebhookRequest(
          request,
          options.secret
        );

        if ("error" in verifiedRequest) {
          return status(
            verifiedRequest.error.status,
            verifiedRequest.error.body
          );
        }

        const { deliveryId, envelope } = verifiedRequest;

        writeJsonLog(
          createPlaneWebhookReceivedRecord({
            deliveryId,
            envelope,
            logPayloads: options.logPayloads,
          })
        );
        await maybeReadProjectPagesForIssueWebhook({
          store: options.projectPagesStore,
          deliveryId,
          envelope,
        });

        return status(202, {
          ok: true,
          deliveryId,
          event: envelope.event,
          action: envelope.action,
        });
      },
      {
        parse: "none",
      }
    );
