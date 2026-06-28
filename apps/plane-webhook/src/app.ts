import {
  shouldStartOmpForPlaneWebhook,
  type OmpPlaneWebhookRunner,
} from "@plane-webhook/omp/plane-webhook";
import type { PlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { Elysia } from "elysia";
import { readVerifiedPlaneWebhookRequest } from "./plane";
import { maybeReadProjectPagesForIssueWebhook } from "./project-pages";
import { createPlaneWebhookReceivedRecord, writeJsonLog } from "./webhook-log";

export interface PlaneWebhookAppOptions {
  logPayloads?: boolean;
  ompRunner?: OmpPlaneWebhookRunner;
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
        const ompDecision = shouldStartOmpForPlaneWebhook(envelope);
        let ompResponse:
          | { requested: false }
          | { requested: true; started: boolean; textLength?: number } = {
          requested: false,
        };

        if (ompDecision.matched) {
          writeJsonLog({
            message: "plane_webhook_omp_start_requested",
            deliveryId,
            reasons: ompDecision.reasons,
          });

          if (options.ompRunner) {
            try {
              const result = await options.ompRunner.run({
                deliveryId,
                envelope,
                decision: ompDecision,
              });

              writeJsonLog({
                message: "plane_webhook_omp_completed",
                deliveryId,
                promptAccepted: result.promptAccepted,
                textLength: result.text.length,
                ...(result.modelFallbackMessage
                  ? { modelFallbackMessage: result.modelFallbackMessage }
                  : {}),
              });

              ompResponse = {
                requested: true,
                started: result.promptAccepted,
                textLength: result.text.length,
              };
            } catch (error) {
              writeJsonLog({
                message: "plane_webhook_omp_failed",
                deliveryId,
                error: error instanceof Error ? error.message : "unknown_error",
              });

              ompResponse = { requested: true, started: false };
            }
          } else {
            writeJsonLog({
              message: "plane_webhook_omp_skipped",
              deliveryId,
              reason: "runner_not_configured",
            });

            ompResponse = { requested: true, started: false };
          }
        }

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
          ...(ompDecision.matched ? { omp: ompResponse } : {}),
        });
      },
      {
        parse: "none",
      }
    );
