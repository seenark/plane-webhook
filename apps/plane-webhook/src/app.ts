import {
  type OmpPlaneWebhookRunner,
  type PlaneWebhookOmpStartDecision,
  shouldStartOmpForPlaneWebhook,
} from "@plane-webhook/omp/plane-webhook";
import type { PlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { Elysia } from "elysia";
import {
  createOmpWorkerStore,
  createOmpWorkersSseResponse,
  type OmpWorkerStore,
} from "./omp-workers";
import {
  type PlaneWebhookEnvelope,
  readVerifiedPlaneWebhookRequest,
} from "./plane";
import { readProjectPagesForIssueWebhook } from "./project-pages";
import { createPlaneWebhookReceivedRecord, writeJsonLog } from "./webhook-log";

export type PlaneWebhookOmpJob = () => Promise<void>;

export type PlaneWebhookOmpJobScheduler = (job: PlaneWebhookOmpJob) => void;

export interface PlaneWebhookAppOptions {
  logPayloads?: boolean;
  ompRunner?: OmpPlaneWebhookRunner;
  ompWorkerStore?: OmpWorkerStore;
  projectPagesStore?: PlaneProjectPagesStore;
  scheduleOmpJob?: PlaneWebhookOmpJobScheduler;
  secret: string;
  uiOrigin?: string;
}

type PlaneWebhookOmpResponse =
  | { requested: false }
  | { enqueued: boolean; requested: true };

const scheduleOmpJobSoon: PlaneWebhookOmpJobScheduler = (job) => {
  queueMicrotask(() => {
    job().catch((error: unknown) => {
      writeJsonLog({
        message: "plane_webhook_omp_job_unhandled_error",
        error: error instanceof Error ? error.message : "unknown_error",
      });
    });
  });
};

const createReadOnlyCorsHeaders = (
  request: Request,
  allowedOrigin: string
): Headers => {
  const headers = new Headers();
  const requestOrigin = request.headers.get("origin");

  if (requestOrigin === allowedOrigin) {
    headers.set("Access-Control-Allow-Origin", allowedOrigin);
  }

  return headers;
};

const createJsonResponse = (
  body: unknown,
  request: Request,
  allowedOrigin: string
): Response => {
  const headers = createReadOnlyCorsHeaders(request, allowedOrigin);
  headers.set("Content-Type", "application/json; charset=utf-8");

  return new Response(JSON.stringify(body), {
    headers,
  });
};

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

const runOmpForWebhookJob = async ({
  decision,
  deliveryId,
  envelope,
  ompWorkerStore,
  projectPagesStore,
  runner,
  workerId,
}: {
  decision: PlaneWebhookOmpStartDecision;
  deliveryId: string;
  envelope: PlaneWebhookEnvelope;
  ompWorkerStore?: OmpWorkerStore;
  projectPagesStore?: PlaneProjectPagesStore;
  runner?: OmpPlaneWebhookRunner;
  workerId?: string;
}): Promise<void> => {
  writePlaneWebhookCalledDebug({
    deliveryId,
    event: envelope.event,
    action: envelope.action,
    ompMatched: decision.matched,
    ompReasons: decision.reasons,
  });

  const projectPagesResult = await readProjectPagesForIssueWebhook({
    store: projectPagesStore,
    deliveryId,
    envelope,
  });

  writeJsonLog({
    message: "plane_webhook_omp_project_pages_context",
    deliveryId,
    status: projectPagesResult.status,
    ...(projectPagesResult.status === "read"
      ? {
          projectId: projectPagesResult.projectId,
          workspaceSlug: projectPagesResult.workspaceSlug,
          documents: projectPagesResult.documents.map((document) => ({
            name: document.name,
            found: document.found,
            pageId: document.page?.id ?? null,
            descriptionLength: document.page?.descriptionHtml.length ?? 0,
          })),
        }
      : {}),
    ...(projectPagesResult.status === "skipped"
      ? { reason: projectPagesResult.reason }
      : {}),
    ...(projectPagesResult.status === "failed"
      ? {
          projectId: projectPagesResult.projectId,
          workspaceSlug: projectPagesResult.workspaceSlug,
          error: projectPagesResult.error,
        }
      : {}),
  });

  if (!decision.matched) {
    writePlaneWebhookNotTriggeredDebug({
      deliveryId,
      event: envelope.event,
      action: envelope.action,
    });
    return;
  }

  if (workerId) {
    ompWorkerStore?.markRunning(workerId);
  }

  writeJsonLog({
    message: "plane_webhook_omp_job_started",
    deliveryId,
    reasons: decision.reasons,
  });

  if (!runner) {
    writeJsonLog({
      message: "plane_webhook_omp_skipped",
      deliveryId,
      reason: "runner_not_configured",
    });
    if (workerId) {
      ompWorkerStore?.finishWorker(workerId, {
        status: "skipped",
        error: "runner_not_configured",
      });
    }
    return;
  }

  try {
    const result = await runner.run({
      deliveryId,
      envelope,
      decision,
      projectPages: projectPagesResult,
      logEvent: (record) => {
        writeJsonLog(record);
        if (
          record.message === "plane_webhook_omp_session_event" &&
          typeof record.content === "string" &&
          workerId
        ) {
          ompWorkerStore?.appendDelta(workerId, record.content);
        }
      },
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
    if (workerId) {
      ompWorkerStore?.finishWorker(workerId, {
        status: "completed",
        promptAccepted: result.promptAccepted,
        ...(result.modelFallbackMessage
          ? { modelFallbackMessage: result.modelFallbackMessage }
          : {}),
      });
    }
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "unknown_error";

    writeJsonLog({
      message: "plane_webhook_omp_failed",
      deliveryId,
      error: errorMessage,
    });

    if (workerId) {
      ompWorkerStore?.finishWorker(workerId, {
        status: "failed",
        error: errorMessage,
      });
    }
  }
};

export const createPlaneWebhookApp = (options: PlaneWebhookAppOptions) => {
  const ompWorkerStore = options.ompWorkerStore ?? createOmpWorkerStore();
  const uiOrigin = options.uiOrigin ?? "http://127.0.0.1:5173";

  return new Elysia()
    .get("/", () => ({ ok: true, service: "plane-webhook-receiver" }))
    .get("/omp/workers", ({ request }) =>
      createJsonResponse(
        { workers: ompWorkerStore.listWorkers() },
        request,
        uiOrigin
      )
    )
    .get("/omp/workers/stream", ({ request }) =>
      createOmpWorkersSseResponse(ompWorkerStore, request, uiOrigin)
    )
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
        const workerId = ompDecision.matched
          ? ompWorkerStore.startWorker({
              deliveryId,
              event: envelope.event,
              action: envelope.action,
              reasons: ompDecision.reasons,
            }).id
          : undefined;
        const scheduleOmpJob = options.scheduleOmpJob ?? scheduleOmpJobSoon;
        const ompResponse: PlaneWebhookOmpResponse = ompDecision.matched
          ? { requested: true, enqueued: true }
          : { requested: false };

        scheduleOmpJob(async () => {
          await runOmpForWebhookJob({
            deliveryId,
            envelope,
            decision: ompDecision,
            ompWorkerStore,
            projectPagesStore: options.projectPagesStore,
            runner: options.ompRunner,
            workerId,
          });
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
};
