import type { OmpPlaneWebhookProjectPagesContext } from "@plane-webhook/omp/plane-webhook";
import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import { getIssueProjectContext, type PlaneWebhookEnvelope } from "./plane";
import { writeJsonLog } from "./webhook-log";

export const TARGET_PROJECT_PAGE_NAMES = [
  "PROJECT",
  "BUDGET_TIMELINE",
] as const;

export type TargetProjectPageName = (typeof TARGET_PROJECT_PAGE_NAMES)[number];

export interface TargetProjectPageDocument {
  found: boolean;
  name: TargetProjectPageName;
  page: PlaneProjectPage | null;
}

export const selectTargetProjectPageDocuments = (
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

export interface MaybeReadProjectPagesForIssueWebhookInput {
  deliveryId: string;
  envelope: PlaneWebhookEnvelope;
  store?: PlaneProjectPagesStore;
}

export type ProjectPagesReadResult = OmpPlaneWebhookProjectPagesContext;

export const readProjectPagesForIssueWebhook = async ({
  store,
  deliveryId,
  envelope,
}: MaybeReadProjectPagesForIssueWebhookInput): Promise<ProjectPagesReadResult> => {
  if (!store) {
    return {
      status: "skipped",
      reason: "project_pages_store_not_configured",
    };
  }

  if (envelope.event !== "issue") {
    return {
      status: "skipped",
      reason: "not_issue_create_webhook",
    };
  }

  if (envelope.action !== "create" && envelope.action !== "created") {
    return {
      status: "skipped",
      reason: "not_issue_create_webhook",
    };
  }

  const issueProjectContext = getIssueProjectContext(envelope.data);

  if (!issueProjectContext) {
    writeJsonLog({
      message: "plane_project_pages_skipped",
      deliveryId,
      reason: "missing_issue_project_context",
    });

    return {
      status: "skipped",
      reason: "missing_issue_project_context",
    };
  }

  try {
    const pages = await store.listProjectPages({
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
    });
    const documents = selectTargetProjectPageDocuments(pages);
    const result = {
      status: "read" as const,
      issueId: issueProjectContext.issueId,
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
      targetPageNames: TARGET_PROJECT_PAGE_NAMES,
      documents,
    };

    writeJsonLog({
      message: "plane_project_pages_read",
      deliveryId,
      ...result,
    });

    return result;
  } catch (error) {
    const result = {
      status: "failed" as const,
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
      error: error instanceof Error ? error.message : "unknown_error",
    };

    writeJsonLog({
      message: "plane_project_pages_read_failed",
      deliveryId,
      ...result,
    });

    return result;
  }
};
