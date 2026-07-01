import { describe, expect, it } from "bun:test";
import {
  createPlaneWebhookOmpPrompt,
  type OmpPlaneWebhookProjectPagesContext,
  type PlaneWebhookAgentTriggerEnvelope,
  shouldStartOmpForPlaneWebhook,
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

  it("matches an agent assignee by display name", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: {
          assignees: [
            {
              id: "853c53cb-c698-4791-b809-6a8750420af7",
              first_name: "agent",
              last_name: "",
              email: "agent@a.com",
              display_name: "agent",
            },
          ],
          description_stripped: "say hi",
        },
        activity: { actor: { display_name: "a" } },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_assignee"],
    });
  });

  it("does not match an agent actor without an agent mention or assignee", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: { description_stripped: "say hi", assignees: [] },
        activity: { actor: { display_name: "agent" } },
      })
    );

    expect(decision).toEqual({
      matched: false,
      reasons: [],
    });
  });

  it("returns reasons in mention then assignee order", () => {
    const decision = shouldStartOmpForPlaneWebhook(
      createEnvelope({
        data: {
          description: "@agent",
          assignees: [{ display_name: "agent" }],
        },
      })
    );

    expect(decision).toEqual({
      matched: true,
      reasons: ["agent_mention", "agent_assignee"],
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
      data: {
        description: "please ask @agent to review this",
        assignees: [{ display_name: "agent" }],
      },
      activity: { actor: { display_name: "reviewer" } },
    });
    const prompt = createPlaneWebhookOmpPrompt({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      decision: {
        matched: true,
        reasons: ["agent_mention", "agent_assignee"],
      },
      envelope,
      projectPages,
    });

    expect(prompt).toContain(
      "Delivery ID: 44444444-4444-4444-8444-444444444444"
    );
    expect(prompt).toContain("Trigger reasons: agent_mention, agent_assignee");
    expect(prompt).toContain('"event": "issue"');
    expect(prompt).toContain('"action": "created"');
    expect(prompt).toContain(
      '"webhookId": "11111111-1111-4111-8111-111111111111"'
    );
    expect(prompt).toContain(
      '"workspaceId": "22222222-2222-4222-8222-222222222222"'
    );
    expect(prompt).toContain('"workspaceSlug": "demo"');
    expect(prompt).toContain('"projectPages": {');
    expect(prompt).toContain('"status": "read"');
    expect(prompt).toContain('"name": "PROJECT"');
    expect(prompt).toContain('"descriptionHtml": "<p>Project plan</p>"');
    expect(prompt).toContain('"name": "BUDGET_TIMELINE"');
    expect(prompt).toContain(
      "Acknowledge the event, summarize what work appears to be requested, and use the provided project page context before calling configured Plane tools for more context. Do not modify repository files or spawn subagents. Only use write-capable Plane tools when the webhook explicitly asks for a Plane mutation."
    );
    expect(prompt).not.toContain(
      "Acknowledge the event, summarize what work appears to be requested, and use the configured Plane tools when more Plane context is needed."
    );
  });
});
