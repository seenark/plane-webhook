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

export const maybeReadProjectPagesForIssueWebhook = async ({
  store,
  deliveryId,
  envelope,
}: MaybeReadProjectPagesForIssueWebhookInput): Promise<void> => {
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

    writeJsonLog({
      message: "plane_project_pages_read",
      deliveryId,
      issueId: issueProjectContext.issueId,
      projectId: issueProjectContext.projectId,
      workspaceSlug: envelope.workspace_slug ?? null,
      targetPageNames: TARGET_PROJECT_PAGE_NAMES,
      documents: selectTargetProjectPageDocuments(pages),
    });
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
