import type { PlaneWebhookEnvelope } from "./plane";

export const writeJsonLog = (record: Record<string, unknown>): void => {
  process.stdout.write(`${JSON.stringify(record)}\n`);
};

export interface CreatePlaneWebhookReceivedRecordInput {
  deliveryId: string;
  envelope: PlaneWebhookEnvelope;
  logPayloads?: boolean;
}

export const createPlaneWebhookReceivedRecord = ({
  deliveryId,
  envelope,
  logPayloads,
}: CreatePlaneWebhookReceivedRecordInput): Record<string, unknown> => ({
  message: "plane_webhook_received",
  deliveryId,
  event: envelope.event,
  action: envelope.action,
  webhookId: envelope.webhook_id,
  workspaceId: envelope.workspace_id,
  workspaceSlug: envelope.workspace_slug ?? null,
  ...(logPayloads === true
    ? { data: envelope.data, activity: envelope.activity }
    : {}),
});
