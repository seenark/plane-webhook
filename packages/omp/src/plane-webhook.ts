export interface PlaneWebhookAgentTriggerEnvelope {
  action: string;
  activity: unknown | null;
  data: unknown | null;
  event: string;
  webhook_id: string;
  workspace_id: string;
  workspace_slug?: string | null;
}

export type PlaneWebhookOmpStartReason = "agent_mention" | "agent_actor";

export interface PlaneWebhookOmpStartDecision {
  matched: boolean;
  reasons: PlaneWebhookOmpStartReason[];
}

export interface CreatePlaneWebhookOmpPromptInput {
  decision: PlaneWebhookOmpStartDecision;
  deliveryId: string;
  envelope: PlaneWebhookAgentTriggerEnvelope;
}

export interface OmpPlaneWebhookRunInput {
  decision: PlaneWebhookOmpStartDecision;
  deliveryId: string;
  envelope: PlaneWebhookAgentTriggerEnvelope;
}

export interface OmpPlaneWebhookRunResult {
  modelFallbackMessage?: string;
  promptAccepted: boolean;
  text: string;
}

export interface OmpPlaneWebhookRunner {
  run(input: OmpPlaneWebhookRunInput): Promise<OmpPlaneWebhookRunResult>;
}

const AGENT_MENTION_REGEX = /(^|[^\p{L}\p{N}_])@agent(?=$|[^\p{L}\p{N}_-])/iu;

const ACTOR_KEYS: Record<string, true> = {
  name: true,
  display_name: true,
  displayName: true,
  username: true,
  type: true,
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const normalize = (value: string): string => value.trim().toLowerCase();

const isAgentActorValue = (value: unknown): boolean => {
  if (typeof value === "string") {
    return normalize(value) === "agent";
  }

  if (!isPlainObject(value)) {
    return false;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    if (typeof nestedValue !== "string") {
      continue;
    }

    const normalizedValue = normalize(nestedValue);

    if (ACTOR_KEYS[key] && normalizedValue === "agent") {
      return true;
    }

    if (key === "email" && normalizedValue === "agent@agent") {
      return true;
    }
  }

  return false;
};

const isActorKey = (key: string): boolean =>
  key === "actor" || key.endsWith("_actor");

const scanForTriggers = (
  value: unknown,
  seen: WeakSet<object>
): PlaneWebhookOmpStartDecision => {
  if (typeof value === "string") {
    const hasMention = AGENT_MENTION_REGEX.test(value);
    return {
      matched: hasMention,
      reasons: hasMention ? ["agent_mention"] : [],
    };
  }

  if (Array.isArray(value)) {
    let hasMention = false;
    let hasActor = false;

    for (const item of value) {
      const decision = scanForTriggers(item, seen);
      hasMention ||= decision.reasons.includes("agent_mention");
      hasActor ||= decision.reasons.includes("agent_actor");
    }

    const reasons: PlaneWebhookOmpStartReason[] = [];

    if (hasMention) {
      reasons.push("agent_mention");
    }

    if (hasActor) {
      reasons.push("agent_actor");
    }

    return {
      matched: reasons.length > 0,
      reasons,
    };
  }

  if (!isPlainObject(value)) {
    return {
      matched: false,
      reasons: [],
    };
  }

  if (seen.has(value)) {
    return {
      matched: false,
      reasons: [],
    };
  }

  seen.add(value);

  let hasMention = false;
  let hasActor = false;

  for (const [key, nestedValue] of Object.entries(value)) {
    if (!hasActor && isActorKey(key) && isAgentActorValue(nestedValue)) {
      hasActor = true;
    }

    const decision = scanForTriggers(nestedValue, seen);
    hasMention ||= decision.reasons.includes("agent_mention");
    hasActor ||= decision.reasons.includes("agent_actor");
  }

  const reasons: PlaneWebhookOmpStartReason[] = [];

  if (hasMention) {
    reasons.push("agent_mention");
  }

  if (hasActor) {
    reasons.push("agent_actor");
  }

  return {
    matched: reasons.length > 0,
    reasons,
  };
};

export const shouldStartOmpForPlaneWebhook = (
  envelope: PlaneWebhookAgentTriggerEnvelope
): PlaneWebhookOmpStartDecision => {
  const seen = new WeakSet<object>();
  const roots = [envelope.data, envelope.activity];
  let hasMention = false;
  let hasActor = false;

  for (const root of roots) {
    const decision = scanForTriggers(root, seen);
    hasMention ||= decision.reasons.includes("agent_mention");
    hasActor ||= decision.reasons.includes("agent_actor");
  }

  const reasons: PlaneWebhookOmpStartReason[] = [];

  if (hasMention) {
    reasons.push("agent_mention");
  }

  if (hasActor) {
    reasons.push("agent_actor");
  }

  return {
    matched: reasons.length > 0,
    reasons,
  };
};

export const createPlaneWebhookOmpPrompt = ({
  decision,
  deliveryId,
  envelope,
}: CreatePlaneWebhookOmpPromptInput): string => {
  const redactedEnvelope = {
    event: envelope.event,
    action: envelope.action,
    webhookId: envelope.webhook_id,
    workspaceId: envelope.workspace_id,
    workspaceSlug: envelope.workspace_slug ?? null,
    data: envelope.data,
    activity: envelope.activity,
  };

  return [
    "A Plane webhook matched the temporary @agent bootstrap trigger.",
    `Delivery ID: ${deliveryId}`,
    `Trigger reasons: ${decision.reasons.join(", ")}`,
    "For now, acknowledge the event and summarize what work appears to be requested. Do not modify files, call external services, or spawn subagents.",
    "Plane webhook envelope:",
    JSON.stringify(redactedEnvelope, null, 2),
  ].join("\n\n");
};
