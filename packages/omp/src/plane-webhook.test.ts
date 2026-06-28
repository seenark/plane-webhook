import { describe, expect, it } from "bun:test";
import {
  createPlaneWebhookOmpPrompt,
  shouldStartOmpForPlaneWebhook,
  type PlaneWebhookAgentTriggerEnvelope,
} from "./plane-webhook";

const createEnvelope = (
  overrides: Partial<PlaneWebhookAgentTriggerEnvelope> = {}
): PlaneWebhookAgentTriggerEnvelope => ({
  action: "created",
  event: "issue",
  webhook_id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  workspace_slug: "demo",
  data: null,
  activity: null,
  ...overrides,
});

describe("shouldStartOmpForPlaneWebhook", () => {
  it("matches an @agent mention in data", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: { description: "please ask @agent to review this" },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_mention"],
    });
  });

  it("matches mentions case-insensitively", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: { description: "Ping @Agent" },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_mention"],
    });
  });

  it("does not match email addresses", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: { description: "email user@agent.com" },
      })
    );

    expect(decision).toEqual({
      matched: false,
      reasons: [],
    });
  });

  it("matches an agent actor", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        activity: { actor: { display_name: "agent" } },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_actor"],
    });
  });

  it("returns reasons in mention then actor order", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: { description: "@agent" },
        activity: { actor: "agent" },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_mention", "agent_actor"],
    });
  });

  it("returns no match for null payloads", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({ data: null, activity: null })
    );

    expect(decision).toEqual({
      matched: false,
      reasons: [],
    });
  });
});

describe("createPlaneWebhookOmpPrompt", () => {
  it("includes the delivery id, reasons, and webhook fields", () => {
    const envelope = createEnvelope({
      data: { description: "please ask @agent to review this" },
      activity: { actor: { display_name: "agent" } },
    });
    const prompt = createPlaneWebhookOmpPrompt({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      decision: {
        matched: true,
        reasons: ["agent_mention", "agent_actor"],
      },
      envelope,
    });

    expect(prompt).toContain("Delivery ID: 44444444-4444-4444-8444-444444444444");
    expect(prompt).toContain("Trigger reasons: agent_mention, agent_actor");
    expect(prompt).toContain('"event": "issue"');
    expect(prompt).toContain('"action": "created"');
    expect(prompt).toContain('"webhookId": "11111111-1111-4111-8111-111111111111"');
    expect(prompt).toContain('"workspaceId": "22222222-2222-4222-8222-222222222222"');
    expect(prompt).toContain('"workspaceSlug": "demo"');
  });
});
