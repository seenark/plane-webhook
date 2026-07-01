import { describe, expect, it } from "bun:test";
import { formatPlaneWebhookLogLine } from "./pretty-log";

describe("formatPlaneWebhookLogLine", () => {
  it("formats received webhook logs", () => {
    const result = formatPlaneWebhookLogLine(
      '{"message":"plane_webhook_received","deliveryId":"d1","event":"issue","action":"created","workspaceSlug":"demo"}'
    );

    expect(result).toContain("Webhook received: issue.created delivery=d1");
    expect(result).toContain("workspace=demo");
  });

  it("passes through non-json lines", () => {
    const line = "Plane webhook receiver listening on http://127.0.0.1:3001";

    expect(formatPlaneWebhookLogLine(line)).toBe(line);
  });

  it("formats project page summaries", () => {
    const result = formatPlaneWebhookLogLine(
      JSON.stringify({
        message: "plane_project_pages_read",
        deliveryId: "d1",
        projectId: "p1",
        documents: [
          {
            name: "PROJECT",
            found: true,
            page: {
              id: "page-1",
              descriptionHtml: "<p>Project plan</p>",
            },
          },
          {
            name: "BUDGET_TIMELINE",
            found: false,
            page: null,
          },
        ],
      })
    );

    expect(result).toContain("[found] PROJECT");
    expect(result).toContain("chars=19");
    expect(result).toContain("[missing] BUDGET_TIMELINE");
  });

  it("formats assistant text deltas as content only", () => {
    const result = formatPlaneWebhookLogLine(
      JSON.stringify({
        message: "plane_webhook_omp_session_event",
        eventType: "message_update",
        content: "ack",
      })
    );

    expect(result).toBe("ack");
  });

  it("suppresses non-text OMP session events", () => {
    const result = formatPlaneWebhookLogLine(
      JSON.stringify({
        message: "plane_webhook_omp_session_event",
        eventType: "turn_end",
      })
    );

    expect(result).toBe("");
  });
});
