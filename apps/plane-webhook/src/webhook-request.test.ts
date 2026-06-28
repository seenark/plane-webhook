import { describe, expect, it } from "bun:test";
import { z } from "zod";
import { createPlaneSignature, verifyPlaneSignature } from "./plane";
import { readVerifiedJsonWebhookRequest } from "./webhook-request";

const schema = z.object({
  event: z.enum(["issue"]),
  action: z.string().min(1),
});

const secret = "plane_wh_test_secret";
const rawBody = JSON.stringify({ event: "issue", action: "created" });

const createRequest = (body: string, event = "issue") =>
  new Request("http://localhost/webhooks/plane", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
      "x-plane-event": event,
      "x-plane-signature": createPlaneSignature(body, secret),
    },
    body,
  });

describe("readVerifiedJsonWebhookRequest", () => {
  it("returns delivery id and parsed envelope for a valid signed JSON request", async () => {
    const verifiedRequest = await readVerifiedJsonWebhookRequest({
      deliveryHeaderName: "x-plane-delivery",
      eventHeaderName: "x-plane-event",
      request: createRequest(rawBody),
      schema,
      secret,
      signatureHeaderName: "x-plane-signature",
      verifySignature: verifyPlaneSignature,
    });

    expect(verifiedRequest).toEqual({
      deliveryId: "44444444-4444-4444-8444-444444444444",
      envelope: { event: "issue", action: "created" },
    });
  });

  it("rejects unsupported content types", async () => {
    const verifiedRequest = await readVerifiedJsonWebhookRequest({
      deliveryHeaderName: "x-plane-delivery",
      eventHeaderName: "x-plane-event",
      request: new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "text/plain",
        },
        body: rawBody,
      }),
      schema,
      secret,
      signatureHeaderName: "x-plane-signature",
      verifySignature: verifyPlaneSignature,
    });

    expect(verifiedRequest).toEqual({
      error: {
        status: 415,
        body: { error: "unsupported_media_type" },
      },
    });
  });

  it("rejects event header mismatches", async () => {
    const verifiedRequest = await readVerifiedJsonWebhookRequest({
      deliveryHeaderName: "x-plane-delivery",
      eventHeaderName: "x-plane-event",
      request: createRequest(rawBody, "project"),
      schema,
      secret,
      signatureHeaderName: "x-plane-signature",
      verifySignature: verifyPlaneSignature,
    });

    expect(verifiedRequest).toEqual({
      error: {
        status: 400,
        body: { error: "event_header_mismatch" },
      },
    });
  });
});
