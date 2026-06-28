import {
  type OmpPlaneWebhookRunInput,
  type OmpPlaneWebhookRunner,
  shouldStartOmpForPlaneWebhook,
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
type PlaneWebhookOmpResponse =
  | { requested: false }
  | { requested: true; started: boolean; textLength?: number };

const writePlaneWebhookCalledDebug = ({
  action,
  deliveryId,
  event,
  ompMatched,
  ompReasons,
}: {
  action: string;
  deliveryId: string;
  event: string;
  ompMatched: boolean;
  ompReasons: string[];
}): void => {
  writeJsonLog({
    message: "plane_webhook_called_debug",
    deliveryId,
    event,
    action,
    ompMatched,
    ompReasons,
  });
};

const writePlaneWebhookNotTriggeredDebug = ({
  action,
  deliveryId,
  event,
}: {
  action: string;
  deliveryId: string;
  event: string;
}): void => {
  writeJsonLog({
    message: "plane_webhook_omp_not_triggered_debug",
    deliveryId,
    event,
    action,
    reason: "no_agent_mention_or_agent_assignee",
  });
};

const runOmpForWebhook = async ({
  decision,
  deliveryId,
  envelope,
  runner,
}: OmpPlaneWebhookRunInput & {
  runner?: OmpPlaneWebhookRunner;
}): Promise<PlaneWebhookOmpResponse> => {
  writePlaneWebhookCalledDebug({
    deliveryId,
    event: envelope.event,
    action: envelope.action,
    ompMatched: decision.matched,
    ompReasons: decision.reasons,
  });

  if (!decision.matched) {
    writePlaneWebhookNotTriggeredDebug({
      deliveryId,
      event: envelope.event,
      action: envelope.action,
    });
    return { requested: false };
  }

  writeJsonLog({
    message: "plane_webhook_omp_start_requested",
    deliveryId,
    reasons: decision.reasons,
  });

  if (!runner) {
    writeJsonLog({
      message: "plane_webhook_omp_skipped",
      deliveryId,
      reason: "runner_not_configured",
    });

    return { requested: true, started: false };
  }

  try {
    const result = await runner.run({
      deliveryId,
      envelope,
      decision,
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

    return {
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

    return { requested: true, started: false };
  }
};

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
        const ompResponse = await runOmpForWebhook({
          deliveryId,
          envelope,
          decision: ompDecision,
          runner: options.ompRunner,
        });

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
          ...(ompResponse.requested ? { omp: ompResponse } : {}),
        });
      },
      {
        parse: "none",
      }
    );
