import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import { Elysia } from "elysia";
import {
  getIssueProjectContext,
  type PlaneWebhookEnvelope,
  planeWebhookEnvelopeSchema,
  verifyPlaneSignature,
} from "./plane";

export interface PlaneWebhookAppOptions {
  logPayloads?: boolean;
  projectPagesStore?: PlaneProjectPagesStore;
  secret: string;
}

interface WebhookRequestError {
  body: { error: string };
  status: 400 | 401 | 415;
}

type VerifiedWebhookRequest =
  | {
      deliveryId: string;
      envelope: PlaneWebhookEnvelope;
    }
  | {
      error: WebhookRequestError;
    };

const TARGET_PROJECT_PAGE_NAMES = ["PROJECT", "BUDGET_TIMELINE"] as const;

type TargetProjectPageName = (typeof TARGET_PROJECT_PAGE_NAMES)[number];

interface TargetProjectPageDocument {
  found: boolean;
  name: TargetProjectPageName;
  page: PlaneProjectPage | null;
}

const writeJsonLog = (record: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify(record)}\n`);
};

const readVerifiedWebhookRequest = async (
  request: Request,
  secret: string
): Promise<VerifiedWebhookRequest> => {
  const contentType = request.headers.get("content-type") ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      error: { status: 415, body: { error: "unsupported_media_type" } },
    };
  }

  const deliveryId = request.headers.get("x-plane-delivery")?.trim();

  if (!deliveryId) {
    return { error: { status: 400, body: { error: "missing_delivery_id" } } };
  }

  const eventHeader = request.headers.get("x-plane-event")?.trim();

  if (!eventHeader) {
    return { error: { status: 400, body: { error: "missing_event_header" } } };
  }

  const signature = request.headers.get("x-plane-signature");
  const rawBody = await request.text();

  if (!verifyPlaneSignature(rawBody, signature, secret)) {
    return { error: { status: 401, body: { error: "invalid_signature" } } };
  }

  let parsedBody: unknown;

  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return { error: { status: 400, body: { error: "invalid_json" } } };
  }

  const parsedEnvelope = planeWebhookEnvelopeSchema.safeParse(parsedBody);

  if (!parsedEnvelope.success) {
    return { error: { status: 400, body: { error: "invalid_payload" } } };
  }

  const envelope = parsedEnvelope.data;

  if (eventHeader !== envelope.event) {
    return { error: { status: 400, body: { error: "event_header_mismatch" } } };
  }

  return { deliveryId, envelope };
};

const createReceivedRecord = (
  deliveryId: string,
  envelope: PlaneWebhookEnvelope,
  logPayloads: boolean | undefined
): Record<string, unknown> => ({
  message: "plane_webhook_received",
  deliveryId,
  event: envelope.event,
  action: envelope.action,
  webhookId: envelope.webhook_id,
  workspaceId: envelope.workspace_id,
  workspaceSlug: envelope.workspace_slug ?? null,
  ...(logPayloads === true
    ? {
        data: envelope.data,
        activity: envelope.activity,
      }
    : {}),
});

const selectTargetProjectPageDocuments = (
  pages: PlaneProjectPage[]
): TargetProjectPageDocument[] =>
  TARGET_PROJECT_PAGE_NAMES.map((name) => {
    const page = pages.find((candidate) => candidate.name === name) ?? null;

    return {
      name,
      found: page !== null,
      page,
    };
  });

const logProjectPagesRead = (
  deliveryId: string,
  issueId: string,
  projectId: string,
  workspaceSlug: string | null,
  pages: PlaneProjectPage[]
): void => {
  writeJsonLog({
    message: "plane_project_pages_read",
    deliveryId,
    issueId,
    projectId,
    workspaceSlug,
    targetPageNames: TARGET_PROJECT_PAGE_NAMES,
    documents: selectTargetProjectPageDocuments(pages),
  });
};

const maybeReadProjectPages = async (
  store: PlaneProjectPagesStore | undefined,
  deliveryId: string,
  envelope: PlaneWebhookEnvelope
): Promise<void> => {
  if (!store) {
    return;
  }

  if (envelope.event !== "issue") {
    return;
  }

  if (envelope.action !== "create" && envelope.action !== "created") {
    return;
  }

  const issueProjectContext = getIssueProjectContext(envelope.data);

  if (!issueProjectContext) {
    writeJsonLog({
      message: "plane_project_pages_skipped",
      deliveryId,
      reason: "missing_issue_project_context",
    });
    return;
  }

  try {
    const pages = await store.listProjectPages({
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
    });

    logProjectPagesRead(
      deliveryId,
      issueProjectContext.issueId,
      issueProjectContext.projectId,
      envelope.workspace_slug ?? null,
      pages
    );
  } catch (error) {
    writeJsonLog({
      message: "plane_project_pages_read_failed",
      deliveryId,
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
      error: error instanceof Error ? error.message : "unknown_error",
    });
  }
};

export const createPlaneWebhookApp = (options: PlaneWebhookAppOptions) =>
  new Elysia()
    .get("/", () => ({ ok: true, service: "plane-webhook-receiver" }))
    .post(
      "/webhooks/plane",
      async ({ request, status }) => {
        const verifiedRequest = await readVerifiedWebhookRequest(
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
          createReceivedRecord(deliveryId, envelope, options.logPayloads)
        );
        await maybeReadProjectPages(
          options.projectPagesStore,
          deliveryId,
          envelope
        );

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
