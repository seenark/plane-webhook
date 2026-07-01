import { describe, expect, it } from "bun:test";
import {
  createOmpPlaneWebhookRunner,
  type OmpPlaneWebhookSessionFactory,
} from "./index";
import type {
  OmpPlaneWebhookProjectPagesContext,
  OmpPlaneWebhookRunInput,
} from "./plane-webhook";

const projectPages: OmpPlaneWebhookProjectPagesContext = {
  status: "read",
  issueId: "33333333-3333-4333-8333-333333333333",
  projectId: "55555555-5555-4555-8555-555555555555",
  workspaceSlug: "demo",
  targetPageNames: ["PROJECT", "BUDGET_TIMELINE"],
  documents: [
    {
      name: "PROJECT",
      found: true,
      page: {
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
    },
    {
      name: "BUDGET_TIMELINE",
      found: false,
      page: null,
    },
  ],
};

const runInput: OmpPlaneWebhookRunInput = {
  deliveryId: "44444444-4444-4444-8444-444444444444",
  decision: {
    matched: true,
    reasons: ["agent_mention"],
  },
  envelope: {
    action: "created",
    activity: null,
    data: { description: "please ask @agent to review this" },
    event: "issue",
    webhook_id: "11111111-1111-4111-8111-111111111111",
    workspace_id: "22222222-2222-4222-8222-222222222222",
    workspace_slug: "demo",
  },
  projectPages,
};

describe("createOmpPlaneWebhookRunner", () => {
  it("logs only assistant text deltas and disposes the session", async () => {
    const eventLogs: Record<string, unknown>[] = [];
    const prompts: string[] = [];
    let disposed = false;

    const createSession: OmpPlaneWebhookSessionFactory = () => {
      let listener: ((event: unknown) => void) | undefined;

      return Promise.resolve({
        session: {
          dispose: () => {
            disposed = true;
            return Promise.resolve();
          },
          prompt: (text: string) => {
            prompts.push(text);
            listener?.({
              type: "turn_end",
              message: {
                role: "assistant",
              },
            });
            listener?.({
              type: "message_update",
              assistantMessageEvent: {
                type: "text_delta",
                delta: "ack",
              },
            });
            return Promise.resolve(true);
          },
          subscribe: (next) => {
            listener = next as (event: unknown) => void;
            return () => {
              listener = undefined;
            };
          },
        },
      });
    };

    const result = await createOmpPlaneWebhookRunner({ createSession }).run({
      ...runInput,
      logEvent: (record) => eventLogs.push(record),
    });

    expect(result).toEqual({ promptAccepted: true, text: "ack" });
    expect(eventLogs).toEqual([
      {
        message: "plane_webhook_omp_session_event",
        deliveryId: "44444444-4444-4444-8444-444444444444",
        eventType: "message_update",
        content: "ack",
      },
    ]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(
      "Delivery ID: 44444444-4444-4444-8444-444444444444"
    );
    expect(prompts[0]).toContain('"projectPages"');
    expect(prompts[0]).toContain("Project plan");
    expect(disposed).toBe(true);
  });

  it("disposes the session and rethrows prompt errors", async () => {
    let disposed = false;

    const createSession: OmpPlaneWebhookSessionFactory = () =>
      Promise.resolve({
        session: {
          dispose: () => {
            disposed = true;
            return Promise.resolve();
          },
          prompt: () => Promise.reject(new Error("model failed")),
          subscribe: () => () => undefined,
        },
      });

    await expect(
      createOmpPlaneWebhookRunner({ createSession }).run(runInput)
    ).rejects.toThrow("model failed");
    expect(disposed).toBe(true);
  });
});
