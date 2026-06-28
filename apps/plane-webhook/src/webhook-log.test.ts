import { describe, expect, it } from "bun:test";
import { createPlaneWebhookReceivedRecord, writeJsonLog } from "./webhook-log";

const envelope = {
  event: "issue",
  action: "created",
  webhook_id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  workspace_slug: "demo",
  data: {
    id: "33333333-3333-4333-8333-333333333333",
    project_id: "55555555-5555-4555-8555-555555555555",
  },
  activity: { field: null },
} as const;

describe("createPlaneWebhookReceivedRecord", () => {
  it("omits payload fields when logPayloads is false", () => {
    const record = createPlaneWebhookReceivedRecord({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      envelope,
      logPayloads: false,
    });

    expect(record).toEqual({
      message: "plane_webhook_received",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      webhookId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
    });
    expect(record).not.toHaveProperty("data");
    expect(record).not.toHaveProperty("activity");
  });

  it("includes payload fields when logPayloads is true", () => {
    const record = createPlaneWebhookReceivedRecord({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      envelope,
      logPayloads: true,
    });

    expect(record).toEqual({
      message: "plane_webhook_received",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      webhookId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
      data: envelope.data,
      activity: envelope.activity,
    });
  });
});

describe("writeJsonLog", () => {
  it("writes one JSON line", () => {
    let captured = "";
    const originalWrite = process.stdout.write.bind(process.stdout);

    process.stdout.write = ((chunk: string | Uint8Array): boolean => {
      captured += chunk.toString();
      return true;
    }) as typeof process.stdout.write;

    try {
      writeJsonLog({ message: "test_record" });
    } finally {
      process.stdout.write = originalWrite as typeof process.stdout.write;
    }

    expect(captured).toBe('{"message":"test_record"}\n');
  });
});
