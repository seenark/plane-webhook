import { describe, expect, it } from "bun:test";
import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import {
  type ProjectPagesReadResult,
  readProjectPagesForIssueWebhook,
  selectTargetProjectPageDocuments,
} from "./project-pages";

const issueEnvelope = {
  event: "issue",
  action: "create",
  webhook_id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  workspace_slug: "demo",
  data: {
    id: "33333333-3333-4333-8333-333333333333",
    project_id: "55555555-5555-4555-8555-555555555555",
  },
  activity: { field: null },
} as const;

const createFakeProjectPagesStore = (
  overrides?: Partial<PlaneProjectPagesStore>
): {
  listCalls: Array<{ projectId: string; workspaceSlug?: string | null }>;
  store: PlaneProjectPagesStore;
  updateCalls: Array<{ pageId: string; descriptionHtml?: string }>;
} => {
  const listCalls: Array<{ projectId: string; workspaceSlug?: string | null }> =
    [];
  const updateCalls: Array<{ pageId: string; descriptionHtml?: string }> = [];

  const store: PlaneProjectPagesStore = {
    close: overrides?.close ?? (() => Promise.resolve()),
    listProjectPages:
      overrides?.listProjectPages ??
      ((input) => {
        listCalls.push(input);
        return Promise.resolve([]);
      }),
    updateProjectPage:
      overrides?.updateProjectPage ??
      ((input) => {
        updateCalls.push(input);
        return Promise.resolve({
          access: 0,
          archivedAt: null,
          createdAt: "2026-06-28T00:00:00.000Z",
          descriptionHtml: input.descriptionHtml ?? "",
          descriptionStripped: "",
          id: input.pageId,
          isLocked: false,
          name: input.name ?? "PROJECT",
          updatedAt: "2026-06-28T00:00:00.000Z",
        });
      }),
  };

  return { listCalls, store, updateCalls };
};

const captureStdout = async (run: () => Promise<void>): Promise<string[]> => {
  const records: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);

  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    records.push(chunk.toString());
    return true;
  }) as typeof process.stdout.write;

  try {
    await run();
  } finally {
    process.stdout.write = originalWrite as typeof process.stdout.write;
  }

  return records;
};

const parseStdoutRecords = (records: string[]): Record<string, unknown>[] =>
  records
    .flatMap((record) => record.split("\n"))
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

describe("selectTargetProjectPageDocuments", () => {
  it("marks configured pages as found or missing", () => {
    const pages: PlaneProjectPage[] = [
      {
        id: "66666666-6666-4666-8666-666666666666",
        name: "PROJECT",
        descriptionHtml: "<p>Project plan</p>",
        descriptionStripped: "Project plan",
        access: 0,
        isLocked: false,
        archivedAt: null,
        createdAt: "2026-06-28T00:00:00.000Z",
        updatedAt: "2026-06-28T01:00:00.000Z",
      },
      {
        id: "77777777-7777-4777-8777-777777777777",
        name: "Unrelated",
        descriptionHtml: "<p>Ignore me</p>",
        descriptionStripped: "Ignore me",
        access: 0,
        isLocked: false,
        archivedAt: null,
        createdAt: "2026-06-28T00:00:00.000Z",
        updatedAt: "2026-06-28T01:00:00.000Z",
      },
    ];

    const projectPage = pages[0] ?? null;

    expect(selectTargetProjectPageDocuments(pages)).toEqual([
      {
        name: "PROJECT",
        found: true,
        page: projectPage,
      },
      {
        name: "BUDGET_TIMELINE",
        found: false,
        page: null,
      },
    ]);
  });
});

describe("readProjectPagesForIssueWebhook", () => {
  it("reads pages for issue create webhooks", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();

    const result = await readProjectPagesForIssueWebhook({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      envelope: issueEnvelope,
      store,
    });

    expect(result).toEqual({
      status: "read",
      issueId: "33333333-3333-4333-8333-333333333333",
      projectId: "55555555-5555-4555-8555-555555555555",
      workspaceSlug: "demo",
      targetPageNames: ["PROJECT", "BUDGET_TIMELINE"],
      documents: [
        {
          name: "PROJECT",
          found: false,
          page: null,
        },
        {
          name: "BUDGET_TIMELINE",
          found: false,
          page: null,
        },
      ],
    });
    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);
  });

  it("skips non-issue events", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();

    const result = await readProjectPagesForIssueWebhook({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      envelope: {
        ...issueEnvelope,
        event: "project",
      },
      store,
    });

    expect(result).toEqual({
      status: "skipped",
      reason: "not_issue_create_webhook",
    });
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
  });

  it("returns skipped when the project pages store is not configured", async () => {
    const stdoutRecords = await captureStdout(async () => {
      const result = await readProjectPagesForIssueWebhook({
        deliveryId: "44444444-4444-4444-8444-444444444444",
        envelope: issueEnvelope,
      });

      expect(result).toEqual({
        status: "skipped",
        reason: "project_pages_store_not_configured",
      });
    });

    expect(parseStdoutRecords(stdoutRecords)).toEqual([]);
  });

  it("logs read failures without throwing", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore({
      listProjectPages: (input) => {
        listCalls.push(input);
        return Promise.reject(new Error("database unavailable"));
      },
    });

    let result: ProjectPagesReadResult | undefined;
    const stdoutRecords = await captureStdout(async () => {
      result = await readProjectPagesForIssueWebhook({
        deliveryId: "44444444-4444-4444-8444-444444444444",
        envelope: issueEnvelope,
        store,
      });
    });
    const failedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_project_pages_read_failed"
    );

    expect(result).toEqual({
      status: "failed",
      projectId: "55555555-5555-4555-8555-555555555555",
      workspaceSlug: "demo",
      error: "database unavailable",
    });
    expect(failedLog).toEqual({
      message: "plane_project_pages_read_failed",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      status: "failed",
      projectId: "55555555-5555-4555-8555-555555555555",
      workspaceSlug: "demo",
      error: "database unavailable",
    });
    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);
  });
});
