import { describe, expect, it } from "bun:test";
import {
  createOmpPlaneWebhookRunner,
  type OmpPlaneWebhookSessionFactory,
} from "./index";
import type { OmpPlaneWebhookRunInput } from "./plane-webhook";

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
};

describe("createOmpPlaneWebhookRunner", () => {
  it("prompts the session, collects text, and disposes it", async () => {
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

    const result = await createOmpPlaneWebhookRunner({ createSession }).run(
      runInput
    );

    expect(result).toEqual({ promptAccepted: true, text: "ack" });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(
      "Delivery ID: 44444444-4444-4444-8444-444444444444"
    );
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
