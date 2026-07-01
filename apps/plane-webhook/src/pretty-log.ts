const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const formatUnknownJson = (value: unknown): string => {
  const formatted = JSON.stringify(value, null, 2);
  return formatted ?? String(value);
};

const formatDocumentSummary = (document: unknown): string => {
  if (!isRecord(document)) {
    return `  ${formatUnknownJson(document)}`;
  }

  const name = typeof document.name === "string" ? document.name : "unknown";
  if (document.found !== true) {
    return `  [missing] ${name}`;
  }

  if (isRecord(document.page)) {
    const pageId =
      typeof document.page.id === "string" ? document.page.id : "unknown";
    const descriptionHtml =
      typeof document.page.descriptionHtml === "string"
        ? document.page.descriptionHtml
        : "";

    return `  [found] ${name} page=${pageId} chars=${descriptionHtml.length}`;
  }

  const pageId =
    typeof document.pageId === "string" ? document.pageId : "unknown";
  const descriptionLength =
    typeof document.descriptionLength === "number"
      ? document.descriptionLength
      : 0;

  return `  [found] ${name} page=${pageId} chars=${descriptionLength}`;
};

const formatDocumentLines = (documents: unknown): string[] => {
  if (!Array.isArray(documents)) {
    return [];
  }

  return documents.map((document) => formatDocumentSummary(document));
};

const formatReceivedLog = (record: Record<string, unknown>): string => {
  const workspaceSlug =
    typeof record.workspaceSlug === "string" ? record.workspaceSlug : "unknown";

  return [
    `Webhook received: ${String(record.event)}.${String(record.action)} delivery=${String(record.deliveryId)}`,
    `workspace=${workspaceSlug}`,
  ].join("\n");
};

const formatProjectPagesReadLog = (record: Record<string, unknown>): string =>
  [
    `Project pages read: delivery=${String(record.deliveryId)} project=${String(record.projectId)}`,
    ...formatDocumentLines(record.documents),
  ].join("\n");

const formatOmpJobStartedLog = (record: Record<string, unknown>): string => {
  const reasons = Array.isArray(record.reasons)
    ? record.reasons.map((reason) => String(reason)).join(", ")
    : "";

  return `OMP job started: delivery=${String(record.deliveryId)} reasons=${reasons}`;
};

const formatOmpProjectPagesContextLog = (
  record: Record<string, unknown>
): string =>
  [
    `OMP page context: delivery=${String(record.deliveryId)} status=${String(record.status)}`,
    ...formatDocumentLines(record.documents),
  ].join("\n");

const formatOmpSessionEventLog = (record: Record<string, unknown>): string => {
  if (typeof record.content === "string") {
    return record.content;
  }

  return "";
};

const formatOmpCompletedLog = (record: Record<string, unknown>): string =>
  `OMP completed: delivery=${String(record.deliveryId)} promptAccepted=${String(record.promptAccepted)} textLength=${String(record.textLength)}`;

const formatOmpFailedLog = (record: Record<string, unknown>): string =>
  `OMP failed: delivery=${String(record.deliveryId)} error=${String(record.error)}`;

const LOG_FORMATTERS: Record<
  string,
  (record: Record<string, unknown>) => string
> = {
  plane_webhook_received: formatReceivedLog,
  plane_project_pages_read: formatProjectPagesReadLog,
  plane_webhook_omp_job_started: formatOmpJobStartedLog,
  plane_webhook_omp_project_pages_context: formatOmpProjectPagesContextLog,
  plane_webhook_omp_session_event: formatOmpSessionEventLog,
  plane_webhook_omp_completed: formatOmpCompletedLog,
  plane_webhook_omp_failed: formatOmpFailedLog,
};

export const formatPlaneWebhookLogLine = (line: string): string => {
  if (line.trim() === "") {
    return "";
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(line);
  } catch {
    return line;
  }

  if (!isRecord(parsed)) {
    return formatUnknownJson(parsed);
  }

  const formatter =
    typeof parsed.message === "string"
      ? LOG_FORMATTERS[parsed.message]
      : undefined;

  return formatter ? formatter(parsed) : formatUnknownJson(parsed);
};
