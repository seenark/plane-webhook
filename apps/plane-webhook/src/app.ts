import { Elysia } from "elysia";
import { planeWebhookEnvelopeSchema, verifyPlaneSignature } from "./plane";

export interface PlaneWebhookAppOptions {
  logPayloads?: boolean;
  secret: string;
}

export const createPlaneWebhookApp = (options: PlaneWebhookAppOptions) =>
  new Elysia()
    .get("/", () => ({ ok: true, service: "plane-webhook-receiver" }))
    .post(
      "/webhooks/plane",
      async ({ request, status }) => {
        const contentType = request.headers.get("content-type") ?? "";

        if (!contentType.toLowerCase().includes("application/json")) {
          return status(415, { error: "unsupported_media_type" });
        }

        const deliveryId = request.headers.get("x-plane-delivery")?.trim();

        if (!deliveryId) {
          return status(400, { error: "missing_delivery_id" });
        }

        const eventHeader = request.headers.get("x-plane-event")?.trim();

        if (!eventHeader) {
          return status(400, { error: "missing_event_header" });
        }

        const signature = request.headers.get("x-plane-signature");
        const rawBody = await request.text();

        if (!verifyPlaneSignature(rawBody, signature, options.secret)) {
          return status(401, { error: "invalid_signature" });
        }

        let parsedBody: unknown;

        try {
          parsedBody = JSON.parse(rawBody);
        } catch {
          return status(400, { error: "invalid_json" });
        }

        const parsedEnvelope = planeWebhookEnvelopeSchema.safeParse(parsedBody);

        if (!parsedEnvelope.success) {
          return status(400, { error: "invalid_payload" });
        }

        const envelope = parsedEnvelope.data;

        if (eventHeader !== envelope.event) {
          return status(400, { error: "event_header_mismatch" });
        }

        const record = {
          message: "plane_webhook_received",
          deliveryId,
          event: envelope.event,
          action: envelope.action,
          webhookId: envelope.webhook_id,
          workspaceId: envelope.workspace_id,
          workspaceSlug: envelope.workspace_slug ?? null,
          ...(options.logPayloads === true
            ? {
                data: envelope.data,
                activity: envelope.activity,
              }
            : {}),
        };

        process.stdout.write(`${JSON.stringify(record)}\n`);

        return status(202, {
          ok: true,
          deliveryId,
          event: envelope.event,
          action: envelope.action,
        });
      },
      {
        parse: "none",
      }
    );
