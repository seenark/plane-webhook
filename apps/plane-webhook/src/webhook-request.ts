import type { z } from "zod";

export type WebhookRequestErrorStatus = 400 | 401 | 415;

export type WebhookRequestErrorCode =
  | "unsupported_media_type"
  | "missing_delivery_id"
  | "missing_event_header"
  | "invalid_signature"
  | "invalid_json"
  | "invalid_payload"
  | "event_header_mismatch";

export interface WebhookRequestError {
  body: { error: WebhookRequestErrorCode };
  status: WebhookRequestErrorStatus;
}

export type VerifiedJsonWebhookRequest<TEnvelope> =
  | { deliveryId: string; envelope: TEnvelope }
  | { error: WebhookRequestError };

export interface ReadVerifiedJsonWebhookRequestOptions<
  TEnvelope extends { event: string },
> {
  deliveryHeaderName: string;
  eventHeaderName: string;
  request: Request;
  schema: z.ZodType<TEnvelope>;
  secret: string;
  signatureHeaderName: string;
  verifySignature: (
    rawBody: string,
    signature: string | null,
    secret: string
  ) => boolean;
}

export const readVerifiedJsonWebhookRequest = async <
  TEnvelope extends { event: string },
>({
  deliveryHeaderName,
  eventHeaderName,
  request,
  schema,
  secret,
  signatureHeaderName,
  verifySignature,
}: ReadVerifiedJsonWebhookRequestOptions<TEnvelope>): Promise<
  VerifiedJsonWebhookRequest<TEnvelope>
> => {
  const contentType = request.headers.get("content-type") ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      error: { status: 415, body: { error: "unsupported_media_type" } },
    };
  }

  const deliveryId = request.headers.get(deliveryHeaderName)?.trim();

  if (!deliveryId) {
    return {
      error: { status: 400, body: { error: "missing_delivery_id" } },
    };
  }

  const eventHeader = request.headers.get(eventHeaderName)?.trim();

  if (!eventHeader) {
    return {
      error: { status: 400, body: { error: "missing_event_header" } },
    };
  }

  const rawBody = await request.text();

  if (
    !verifySignature(rawBody, request.headers.get(signatureHeaderName), secret)
  ) {
    return {
      error: { status: 401, body: { error: "invalid_signature" } },
    };
  }

  let parsedBody: unknown;

  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return {
      error: { status: 400, body: { error: "invalid_json" } },
    };
  }

  const parsedEnvelope = schema.safeParse(parsedBody);

  if (!parsedEnvelope.success) {
    return {
      error: { status: 400, body: { error: "invalid_payload" } },
    };
  }

  if (eventHeader !== parsedEnvelope.data.event) {
    return {
      error: { status: 400, body: { error: "event_header_mismatch" } },
    };
  }

  return { deliveryId, envelope: parsedEnvelope.data };
};
