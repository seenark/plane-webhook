import type { PlaneProjectPage } from "@plane-webhook/plane-postgres";

export interface PlaneWebhookAgentTriggerEnvelope {
  action: string;
  activity: unknown | null;
  data: unknown | null;
  event: string;
  webhook_id: string;
  workspace_id: string;
  workspace_slug?: string | null;
}

export type PlaneWebhookOmpStartReason = "agent_mention" | "agent_assignee";

export interface PlaneWebhookOmpStartDecision {
  matched: boolean;
  reasons: PlaneWebhookOmpStartReason[];
}

export type OmpPlaneWebhookProjectPagesSkipReason =
  | "project_pages_store_not_configured"
  | "not_issue_create_webhook"
  | "missing_issue_project_context";

export interface OmpPlaneWebhookProjectPageDocument {
  found: boolean;
  name: "PROJECT" | "BUDGET_TIMELINE";
  page: PlaneProjectPage | null;
}

export interface OmpPlaneWebhookProjectPagesSkipped {
  reason: OmpPlaneWebhookProjectPagesSkipReason;
  status: "skipped";
}

export interface OmpPlaneWebhookProjectPagesRead {
  documents: OmpPlaneWebhookProjectPageDocument[];
  issueId: string;
  projectId: string;
  status: "read";
  targetPageNames: readonly ["PROJECT", "BUDGET_TIMELINE"];
  workspaceSlug: string | null;
}

export interface OmpPlaneWebhookProjectPagesFailed {
  error: string;
  projectId: string;
  status: "failed";
  workspaceSlug: string | null;
}

export type OmpPlaneWebhookProjectPagesContext =
  | OmpPlaneWebhookProjectPagesSkipped
  | OmpPlaneWebhookProjectPagesRead
  | OmpPlaneWebhookProjectPagesFailed;

export type OmpPlaneWebhookEventLogger = (
  record: Record<string, unknown>
) => void;

export interface CreatePlaneWebhookOmpPromptInput {
  decision: PlaneWebhookOmpStartDecision;
  deliveryId: string;
  envelope: PlaneWebhookAgentTriggerEnvelope;
  projectPages?: OmpPlaneWebhookProjectPagesContext;
}

export interface OmpPlaneWebhookRunInput {
  decision: PlaneWebhookOmpStartDecision;
  deliveryId: string;
  envelope: PlaneWebhookAgentTriggerEnvelope;
  logEvent?: OmpPlaneWebhookEventLogger;
  projectPages?: OmpPlaneWebhookProjectPagesContext;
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

const ASSIGNEE_AGENT_KEYS: Record<string, true> = {
  display_name: true,
  displayName: true,
  first_name: true,
  firstName: true,
  name: true,
  username: true,
};

const NO_TRIGGER_DECISION: PlaneWebhookOmpStartDecision = {
  matched: false,
  reasons: [],
};

interface PlaneWebhookTriggerFlags {
  hasAssignee: boolean;
  hasMention: boolean;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const normalize = (value: string): string => value.trim().toLowerCase();

const isAgentEmail = (value: string): boolean => {
  const [localPart] = value.split("@", 1);
  return normalize(localPart ?? "") === "agent";
};

const isAgentAssigneeValue = (value: unknown): boolean => {
  if (typeof value === "string") {
    return normalize(value) === "agent" || isAgentEmail(value);
  }

  if (!isPlainObject(value)) {
    return false;
  }

  for (const [key, nestedValue] of Object.entries(value)) {
    if (typeof nestedValue !== "string") {
      continue;
    }

    const normalizedValue = normalize(nestedValue);

    if (ASSIGNEE_AGENT_KEYS[key] && normalizedValue === "agent") {
      return true;
    }

    if (key === "email" && isAgentEmail(nestedValue)) {
      return true;
    }
  }

  return false;
};

const isAssigneesKey = (key: string): boolean => key === "assignees";

const createDecision = ({
  hasAssignee,
  hasMention,
}: PlaneWebhookTriggerFlags): PlaneWebhookOmpStartDecision => {
  const reasons: PlaneWebhookOmpStartReason[] = [];

  if (hasMention) {
    reasons.push("agent_mention");
  }

  if (hasAssignee) {
    reasons.push("agent_assignee");
  }

  return {
    matched: reasons.length > 0,
    reasons,
  };
};

const mergeDecisionFlags = (
  flags: PlaneWebhookTriggerFlags,
  decision: PlaneWebhookOmpStartDecision
): void => {
  flags.hasMention ||= decision.reasons.includes("agent_mention");
  flags.hasAssignee ||= decision.reasons.includes("agent_assignee");
};

const scanAssigneeValue = (value: unknown): boolean => {
  if (Array.isArray(value)) {
    return value.some(isAgentAssigneeValue);
  }

  return isAgentAssigneeValue(value);
};

const scanForTriggers = (
  value: unknown,
  seen: WeakSet<object>
): PlaneWebhookOmpStartDecision => {
  if (typeof value === "string") {
    return createDecision({
      hasMention: AGENT_MENTION_REGEX.test(value),
      hasAssignee: false,
    });
  }

  if (Array.isArray(value)) {
    const flags: PlaneWebhookTriggerFlags = {
      hasMention: false,
      hasAssignee: false,
    };

    for (const item of value) {
      mergeDecisionFlags(flags, scanForTriggers(item, seen));
    }

    return createDecision(flags);
  }

  if (!isPlainObject(value) || seen.has(value)) {
    return NO_TRIGGER_DECISION;
  }

  seen.add(value);

  const flags: PlaneWebhookTriggerFlags = {
    hasMention: false,
    hasAssignee: false,
  };

  for (const [key, nestedValue] of Object.entries(value)) {
    if (!flags.hasAssignee && isAssigneesKey(key)) {
      flags.hasAssignee = scanAssigneeValue(nestedValue);
    }

    mergeDecisionFlags(flags, scanForTriggers(nestedValue, seen));
  }

  return createDecision(flags);
};

export const shouldStartOmpForPlaneWebhook = (
  envelope: PlaneWebhookAgentTriggerEnvelope
): PlaneWebhookOmpStartDecision => {
  const flags: PlaneWebhookTriggerFlags = {
    hasMention: false,
    hasAssignee: false,
  };
  const seen = new WeakSet<object>();

  for (const root of [envelope.data, envelope.activity]) {
    mergeDecisionFlags(flags, scanForTriggers(root, seen));
  }

  return createDecision(flags);
};
export const createPlaneWebhookOmpPrompt = ({
  decision,
  deliveryId,
  envelope,
  projectPages,
}: CreatePlaneWebhookOmpPromptInput): string => {
  const redactedEnvelope = {
    event: envelope.event,
    action: envelope.action,
    webhookId: envelope.webhook_id,
    workspaceId: envelope.workspace_id,
    workspaceSlug: envelope.workspace_slug ?? null,
    data: envelope.data,
    activity: envelope.activity,
    projectPages: projectPages ?? {
      status: "skipped",
      reason: "project_pages_store_not_configured",
    },
  };

  return [
    "A Plane webhook matched the temporary @agent bootstrap trigger.",
    `Delivery ID: ${deliveryId}`,
    `Trigger reasons: ${decision.reasons.join(", ")}`,
    "Acknowledge the event, summarize what work appears to be requested, and use the provided project page context before calling configured Plane tools for more context. Do not modify repository files or spawn subagents. Only use write-capable Plane tools when the webhook explicitly asks for a Plane mutation.",
    "Plane webhook envelope:",
    JSON.stringify(redactedEnvelope, null, 2),
  ].join("\n\n");
};
