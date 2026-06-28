import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import {
  readVerifiedJsonWebhookRequest,
  type VerifiedJsonWebhookRequest,
} from "./webhook-request";

const PLANE_SIGNATURE_REGEX = /^[0-9a-f]{64}$/i;

export const PLANE_WEBHOOK_EVENTS = [
  "project",
  "issue",
  "cycle",
  "module",
  "issue_comment",
  "cycle_issue",
  "module_issue",
] as const;

export type PlaneWebhookEvent = (typeof PLANE_WEBHOOK_EVENTS)[number];

export const planeWebhookEnvelopeSchema = z.object({
  event: z.enum(PLANE_WEBHOOK_EVENTS),
  action: z.string().min(1),
  webhook_id: z.uuid(),
  workspace_id: z.uuid(),
  workspace_slug: z.string().min(1).nullable().optional(),
  data: z.unknown().nullable(),
  activity: z.unknown().nullable(),
});

export type PlaneWebhookEnvelope = z.infer<typeof planeWebhookEnvelopeSchema>;

export interface PlaneIssueProjectContext {
  issueId: string;
  projectId: string;
}

const planeIssueProjectContextSchema = z
  .object({
    id: z.uuid(),
    project_id: z.uuid().optional(),
    project: z.uuid().optional(),
  })
  .transform((value): PlaneIssueProjectContext | null => {
    const projectId = value.project_id ?? value.project;

    if (!projectId) {
      return null;
    }

    return {
      issueId: value.id,
      projectId,
    };
  });

export const getIssueProjectContext = (
  data: unknown
): PlaneIssueProjectContext | null => {
  const parsed = planeIssueProjectContextSchema.safeParse(data);

  return parsed.success ? parsed.data : null;
};

export const createPlaneSignature = (rawBody: string, secret: string): string =>
  createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");

export const verifyPlaneSignature = (
  rawBody: string,
  signature: string | null,
  secret: string
): boolean => {
  if (!signature) {
    return false;
  }

  const trimmedSignature = signature.trim();

  if (!PLANE_SIGNATURE_REGEX.test(trimmedSignature)) {
    return false;
  }

  const expectedSignature = createPlaneSignature(rawBody, secret);
  const actualBuffer = Buffer.from(trimmedSignature, "hex");
  const expectedBuffer = Buffer.from(expectedSignature, "hex");

  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(actualBuffer, expectedBuffer);
};

export const readVerifiedPlaneWebhookRequest = (
  request: Request,
  secret: string
): Promise<VerifiedJsonWebhookRequest<PlaneWebhookEnvelope>> =>
  readVerifiedJsonWebhookRequest({
    request,
    secret,
    deliveryHeaderName: "x-plane-delivery",
    eventHeaderName: "x-plane-event",
    signatureHeaderName: "x-plane-signature",
    schema: planeWebhookEnvelopeSchema,
    verifySignature: verifyPlaneSignature,
  });
