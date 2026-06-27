import { describe, expect, it } from "bun:test";
import { createPlaneWebhookApp } from "./app";
import { createPlaneSignature } from "./plane";

describe("createPlaneWebhookApp", () => {
  it("returns service metadata for GET /", async () => {
    const app = createPlaneWebhookApp({
      secret: "plane_wh_test_secret",
      logPayloads: false,
    });

    const response = await app.handle(new Request("http://localhost/"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ok: true,
      service: "plane-webhook-receiver",
    });
  });

  it("accepts a valid signed Plane delivery", async () => {
    const secret = "plane_wh_test_secret";
    const rawBody =
      '{"event": "issue", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "workspace_slug": "demo", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}';
    const signature = createPlaneSignature(rawBody, secret);
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "issue",
          "x-plane-signature": signature,
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
    });
  });

  it("accepts a signed Plane delivery without workspace_slug", async () => {
    const secret = "plane_wh_test_secret";
    const rawBody =
      '{"event": "issue", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}';
    const signature = createPlaneSignature(rawBody, secret);
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "issue",
          "x-plane-signature": signature,
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
    });
  });

  it("rejects an invalid signature", async () => {
    const secret = "plane_wh_test_secret";
    const rawBody =
      '{"event": "issue", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "workspace_slug": "demo", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}';
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "issue",
          "x-plane-signature":
            "0000000000000000000000000000000000000000000000000000000000000000",
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_signature" });
  });

  it("rejects a mismatched event header", async () => {
    const secret = "plane_wh_test_secret";
    const rawBody =
      '{"event": "issue", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "workspace_slug": "demo", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}';
    const signature = createPlaneSignature(rawBody, secret);
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "project",
          "x-plane-signature": signature,
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "event_header_mismatch" });
  });

  it("rejects an unknown Plane event", async () => {
    const secret = "plane_wh_test_secret";
    const rawBody =
      '{"event": "unknown", "action": "created", "webhook_id": "11111111-1111-4111-8111-111111111111", "workspace_id": "22222222-2222-4222-8222-222222222222", "workspace_slug": "demo", "data": {"id": "33333333-3333-4333-8333-333333333333"}, "activity": {"field": null}}';
    const signature = createPlaneSignature(rawBody, secret);
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "unknown",
          "x-plane-signature": signature,
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_payload" });
  });
});
