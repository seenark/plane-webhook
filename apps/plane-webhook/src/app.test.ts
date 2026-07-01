import { describe, expect, it } from "bun:test";
import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import { createPlaneWebhookApp } from "./app";
import { createOmpWorkerStore } from "./omp-workers";
import { createPlaneSignature } from "./plane";

const secret = "plane_wh_test_secret";
const issueCreatedBody = JSON.stringify({
  event: "issue",
  action: "created",
  webhook_id: "11111111-1111-4111-8111-111111111111",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  workspace_slug: "demo",
  data: {
    id: "33333333-3333-4333-8333-333333333333",
    project_id: "55555555-5555-4555-8555-555555555555",
  },
  activity: { field: null },
});

const createSignedRequest = (rawBody: string, event = "issue") =>
  new Request("http://localhost/webhooks/plane", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
      "x-plane-event": event,
      "x-plane-signature": createPlaneSignature(rawBody, secret),
    },
    body: rawBody,
  });

const captureStdout = async (run: () => Promise<void>): Promise<string[]> => {
  const records: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array): boolean => {
    records.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;

  try {
    await run();
  } finally {
    process.stdout.write = originalWrite as typeof process.stdout.write;
  }

  return records;
};
const parseStdoutRecords = (records: string[]): Record<string, unknown>[] =>
  records
    .flatMap((record) => record.split("\n"))
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

const createFakeProjectPagesStore = (
  overrides?: Partial<PlaneProjectPagesStore>
): {
  listCalls: { projectId: string; workspaceSlug?: string | null }[];
  store: PlaneProjectPagesStore;
  updateCalls: unknown[];
} => {
  const listCalls: { projectId: string; workspaceSlug?: string | null }[] = [];
  const updateCalls: unknown[] = [];
  const pages: PlaneProjectPage[] = [
    {
      id: "66666666-6666-4666-8666-666666666666",
      name: "Project overview",
      descriptionHtml: "<p>Hello</p>",
      descriptionStripped: "Hello",
      access: 0,
      isLocked: false,
      archivedAt: null,
      createdAt: "2026-06-28T00:00:00.000Z",
      updatedAt: "2026-06-28T01:00:00.000Z",
    },
  ];
  const firstPage = pages[0];

  if (!firstPage) {
    throw new Error("missing_test_page");
  }

  const baseStore: PlaneProjectPagesStore = {
    listProjectPages: (input) => {
      listCalls.push(input);
      return Promise.resolve(pages);
    },
    updateProjectPage: (input) => {
      updateCalls.push(input);
      return Promise.resolve(firstPage);
    },
    close: () => Promise.resolve(),
  };

  return {
    listCalls,
    updateCalls,
    store: {
      ...baseStore,
      ...overrides,
    },
  };
};

const createCapturedScheduler = (): {
  jobs: Array<() => Promise<void>>;
  scheduleOmpJob: (job: () => Promise<void>) => void;
} => {
  const jobs: Array<() => Promise<void>> = [];

  return {
    jobs,
    scheduleOmpJob: (job) => {
      jobs.push(job);
    },
  };
};

describe("createPlaneWebhookApp", () => {
  it("returns service metadata for GET /", async () => {
    const app = createPlaneWebhookApp({
      secret,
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
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(createSignedRequest(issueCreatedBody));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
    });
  });

  it("creates, updates, and removes an active worker around an OMP job", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        project_id: "55555555-5555-4555-8555-555555555555",
        description: "please ask @agent to review this",
      },
      activity: { field: null },
    });
    const ompWorkerStore = createOmpWorkerStore({
      createId: () => "worker-test-1",
    });
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      scheduleOmpJob,
      ompWorkerStore,
      uiOrigin: "http://127.0.0.1:5173",
      ompRunner: {
        run: (input) => {
          input.logEvent?.({
            message: "plane_webhook_omp_session_event",
            deliveryId: input.deliveryId,
            eventType: "message_update",
            content: "hello",
          });
          return Promise.resolve({
            promptAccepted: true,
            text: "hello",
          });
        },
      },
    });

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
    expect(ompWorkerStore.listWorkers()).toEqual([
      {
        id: "worker-test-1",
        deliveryId: "44444444-4444-4444-8444-444444444444",
        event: "issue",
        action: "created",
        reasons: ["agent_mention"],
        status: "queued",
        createdAt: expect.any(String),
        text: "",
        textLength: 0,
      },
    ]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(ompWorkerStore.listWorkers()).toEqual([]);
  });

  it("serves active workers with origin-scoped CORS headers", async () => {
    const ompWorkerStore = createOmpWorkerStore({
      createId: () => "worker-test-1",
      now: () => new Date("2026-06-29T00:00:00.000Z"),
    });
    const activeWorker = ompWorkerStore.startWorker({
      deliveryId: "delivery-1",
      event: "issue",
      action: "created",
      reasons: ["agent_mention"],
    });
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      ompWorkerStore,
      uiOrigin: "http://127.0.0.1:5173",
    });

    const allowedResponse = await app.handle(
      new Request("http://localhost/omp/workers", {
        headers: {
          Origin: "http://127.0.0.1:5173",
        },
      })
    );

    expect(allowedResponse.status).toBe(200);
    expect(await allowedResponse.json()).toEqual({
      workers: [activeWorker],
    });
    expect(allowedResponse.headers.get("access-control-allow-origin")).toBe(
      "http://127.0.0.1:5173"
    );

    const disallowedResponse = await app.handle(
      new Request("http://localhost/omp/workers", {
        headers: {
          Origin: "http://localhost:4173",
        },
      })
    );

    expect(disallowedResponse.status).toBe(200);
    expect(await disallowedResponse.json()).toEqual({
      workers: [activeWorker],
    });
    expect(disallowedResponse.headers.has("access-control-allow-origin")).toBe(
      false
    );
  });

  it("answers worker endpoint CORS preflight for the configured UI origin", async () => {
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      uiOrigin: "http://127.0.0.1:5173",
    });

    const allowedResponse = await app.handle(
      new Request("http://localhost/omp/workers", {
        method: "OPTIONS",
        headers: {
          Origin: "http://127.0.0.1:5173",
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "content-type",
        },
      })
    );

    expect(allowedResponse.status).toBe(204);
    expect(allowedResponse.headers.get("access-control-allow-origin")).toBe(
      "http://127.0.0.1:5173"
    );
    expect(
      allowedResponse.headers.get("access-control-allow-methods")
    ).toContain("GET");
    expect(
      allowedResponse.headers.get("access-control-allow-headers")
    ).toContain("content-type");

    const disallowedResponse = await app.handle(
      new Request("http://localhost/omp/workers", {
        method: "OPTIONS",
        headers: {
          Origin: "http://localhost:4173",
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "content-type",
        },
      })
    );

    expect(disallowedResponse.status).toBe(204);
    expect(disallowedResponse.headers.has("access-control-allow-origin")).toBe(
      false
    );
  });

  it("serves worker SSE stream with CORS for the configured UI origin", async () => {
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      uiOrigin: "http://127.0.0.1:5173",
    });
    const abortController = new AbortController();

    const response = await app.handle(
      new Request("http://localhost/omp/workers/stream", {
        headers: {
          Origin: "http://127.0.0.1:5173",
        },
        signal: abortController.signal,
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "http://127.0.0.1:5173"
    );
    expect(response.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8"
    );

    abortController.abort();
  });

  it("starts OMP for @agent mention deliveries", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        project_id: "55555555-5555-4555-8555-555555555555",
        description: "please ask @agent to review this",
      },
      activity: { field: null },
    });
    const calls: unknown[] = [];
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const { store } = createFakeProjectPagesStore();
    const ompRunner = {
      run: (input: unknown) => {
        calls.push(input);
        return Promise.resolve({
          promptAccepted: true,
          text: "ack",
        });
      },
    };
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      ompRunner,
      projectPagesStore: store,
      scheduleOmpJob,
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(rawBody));
      expect(calls).toEqual([]);
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });
    const parsedLogs = parseStdoutRecords(stdoutRecords);

    expect(response?.status).toBe(202);
    expect(await response?.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      omp: {
        requested: true,
        enqueued: true,
      },
    });
    expect(calls).toEqual([
      {
        deliveryId: "44444444-4444-4444-8444-444444444444",
        envelope: {
          event: "issue",
          action: "created",
          webhook_id: "11111111-1111-4111-8111-111111111111",
          workspace_id: "22222222-2222-4222-8222-222222222222",
          workspace_slug: "demo",
          data: {
            id: "33333333-3333-4333-8333-333333333333",
            project_id: "55555555-5555-4555-8555-555555555555",
            description: "please ask @agent to review this",
          },
          activity: { field: null },
        },
        decision: {
          matched: true,
          reasons: ["agent_mention"],
        },
        projectPages: {
          status: "read",
          issueId: "33333333-3333-4333-8333-333333333333",
          projectId: "55555555-5555-4555-8555-555555555555",
          workspaceSlug: "demo",
          targetPageNames: ["PROJECT", "BUDGET_TIMELINE"],
          documents: [
            {
              name: "PROJECT",
              found: false,
              page: null,
            },
            {
              name: "BUDGET_TIMELINE",
              found: false,
              page: null,
            },
          ],
        },
        logEvent: expect.any(Function),
      },
    ]);
    expect(
      parsedLogs.some(
        (record) => record.message === "plane_webhook_omp_job_started"
      )
    ).toBe(true);
    expect(
      parsedLogs.some(
        (record) => record.message === "plane_webhook_omp_completed"
      )
    ).toBe(true);
  });

  it("starts OMP for agent assignee deliveries without an @agent mention", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: null,
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        description_stripped: "say hi",
        assignees: [
          {
            id: "853c53cb-c698-4791-b809-6a8750420af7",
            first_name: "agent",
            last_name: "",
            email: "agent@a.com",
            display_name: "agent",
          },
        ],
      },
      activity: { actor: { display_name: "a" } },
    });
    const calls: unknown[] = [];
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      scheduleOmpJob,
      ompRunner: {
        run: (input: unknown) => {
          calls.push(input);
          return Promise.resolve({
            promptAccepted: true,
            text: "ack",
          });
        },
      },
    });

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      omp: {
        requested: true,
        enqueued: true,
      },
    });
    expect(calls).toEqual([]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(calls).toEqual([
      expect.objectContaining({
        decision: {
          matched: true,
          reasons: ["agent_assignee"],
        },
        projectPages: {
          status: "skipped",
          reason: "project_pages_store_not_configured",
        },
        logEvent: expect.any(Function),
      }),
    ]);
  });

  it("logs a temporary no-trigger debug record for deliveries without an @agent mention or agent assignee", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: null,
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        description_stripped: "say hi",
        assignees: [
          {
            id: "99999999-9999-4999-8999-999999999999",
            first_name: "a",
            email: "a@a.com",
            display_name: "a",
          },
        ],
      },
      activity: { actor: { display_name: "agent" } },
    });
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      scheduleOmpJob,
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(rawBody));
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });
    const parsedLogs = parseStdoutRecords(stdoutRecords);

    expect(response?.status).toBe(202);
    expect(await response?.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
    });
    expect(parsedLogs).toContainEqual({
      message: "plane_webhook_omp_not_triggered_debug",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      reason: "no_agent_mention_or_agent_assignee",
    });
  });

  it("acknowledges webhook delivery when OMP startup fails", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        description: "please ask @agent to review this",
      },
      activity: { field: null },
    });
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      scheduleOmpJob,
      ompRunner: {
        run: () => Promise.reject(new Error("omp unavailable")),
      },
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(rawBody));
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });
    const failedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_webhook_omp_failed"
    );

    expect(response?.status).toBe(202);
    expect(await response?.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      omp: {
        requested: true,
        enqueued: true,
      },
    });
    expect(failedLog).toEqual({
      message: "plane_webhook_omp_failed",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      error: "omp unavailable",
    });
  });
  it("rejects non-JSON webhook requests", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "text/plain",
        },
        body: issueCreatedBody,
      })
    );

    expect(response.status).toBe(415);
    expect(await response.json()).toEqual({
      error: "unsupported_media_type",
    });
  });

  it("rejects webhook requests without x-plane-delivery", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-event": "issue",
          "x-plane-signature": createPlaneSignature(issueCreatedBody, secret),
        },
        body: issueCreatedBody,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "missing_delivery_id",
    });
  });

  it("rejects webhook requests without x-plane-event", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-signature": createPlaneSignature(issueCreatedBody, secret),
        },
        body: issueCreatedBody,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "missing_event_header",
    });
  });

  it("rejects signed webhook requests with invalid JSON bodies", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });
    const rawBody = "{";

    const response = await app.handle(
      new Request("http://localhost/webhooks/plane", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-plane-delivery": "44444444-4444-4444-8444-444444444444",
          "x-plane-event": "issue",
          "x-plane-signature": createPlaneSignature(rawBody, secret),
        },
        body: rawBody,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_json" });
  });

  it("logs plane_webhook_received without payload fields when logPayloads is false", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const stdoutRecords = await captureStdout(async () => {
      await app.handle(createSignedRequest(issueCreatedBody));
    });
    const receivedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_webhook_received"
    );

    expect(receivedLog).toEqual({
      message: "plane_webhook_received",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      webhookId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
    });
    expect(receivedLog).not.toHaveProperty("data");
    expect(receivedLog).not.toHaveProperty("activity");
  });

  it("logs plane_webhook_received with payload fields when logPayloads is true", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: true });

    const stdoutRecords = await captureStdout(async () => {
      await app.handle(createSignedRequest(issueCreatedBody));
    });
    const receivedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_webhook_received"
    );
    const parsedBody = JSON.parse(issueCreatedBody) as {
      activity: unknown;
      data: unknown;
    };

    expect(receivedLog).toEqual({
      message: "plane_webhook_received",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
      webhookId: "11111111-1111-4111-8111-111111111111",
      workspaceId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
      data: parsedBody.data,
      activity: parsedBody.activity,
    });
  });

  it("logs PROJECT and missing BUDGET_TIMELINE documents for issue creation webhooks", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore({
      listProjectPages: (input) => {
        listCalls.push(input);
        return Promise.resolve([
          {
            id: "66666666-6666-4666-8666-666666666666",
            name: "PROJECT",
            descriptionHtml: "<p>Project plan</p>",
            descriptionStripped: "Project plan",
            access: 0,
            isLocked: false,
            archivedAt: null,
            createdAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T01:00:00.000Z",
          },
          {
            id: "77777777-7777-4777-8777-777777777777",
            name: "Unrelated",
            descriptionHtml: "<p>Ignore me</p>",
            descriptionStripped: "Ignore me",
            access: 0,
            isLocked: false,
            archivedAt: null,
            createdAt: "2026-06-28T00:00:00.000Z",
            updatedAt: "2026-06-28T01:00:00.000Z",
          },
        ]);
      },
    });
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(issueCreatedBody));
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });

    expect(response?.status).toBe(202);
    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);

    const parsedLogs = parseStdoutRecords(stdoutRecords);
    const projectPagesLog = parsedLogs.find(
      (record) => record.message === "plane_project_pages_read"
    );
    const serializedProjectPagesLog = JSON.stringify(projectPagesLog);

    expect(projectPagesLog).toBeDefined();
    expect(projectPagesLog?.deliveryId).toBe(
      "44444444-4444-4444-8444-444444444444"
    );
    expect(projectPagesLog?.issueId).toBe(
      "33333333-3333-4333-8333-333333333333"
    );
    expect(projectPagesLog?.projectId).toBe(
      "55555555-5555-4555-8555-555555555555"
    );
    expect(projectPagesLog?.workspaceSlug).toBe("demo");
    expect(serializedProjectPagesLog).toContain(
      '"targetPageNames":["PROJECT","BUDGET_TIMELINE"]'
    );
    expect(serializedProjectPagesLog).toContain(
      '"documents":[{"name":"PROJECT","found":true,"page":'
    );
    expect(serializedProjectPagesLog).toContain(
      '"descriptionHtml":"<p>Project plan</p>"'
    );
    expect(serializedProjectPagesLog).toContain(
      '"descriptionStripped":"Project plan"'
    );
    expect(serializedProjectPagesLog).toContain(
      '{"name":"BUDGET_TIMELINE","found":false,"page":null}'
    );
  });

  it("reads project pages after an issue creation webhook", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });

    const response = await app.handle(createSignedRequest(issueCreatedBody));

    expect(response.status).toBe(202);
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);
  });

  it("accepts issue webhooks when project context is missing", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
      },
      activity: { field: null },
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(rawBody));
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });
    const skippedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_project_pages_skipped"
    );

    expect(response?.status).toBe(202);
    expect(skippedLog).toEqual({
      message: "plane_project_pages_skipped",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      reason: "missing_issue_project_context",
    });
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
  });

  it("accepts issue webhooks when project page reading fails", async () => {
    const { listCalls, updateCalls, store } = createFakeProjectPagesStore({
      listProjectPages: (input) => {
        listCalls.push(input);
        return Promise.reject(new Error("database unavailable"));
      },
    });
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });

    let response: Response | undefined;
    const stdoutRecords = await captureStdout(async () => {
      response = await app.handle(createSignedRequest(issueCreatedBody));
      expect(jobs).toHaveLength(1);
      await jobs[0]?.();
    });
    const failedLog = parseStdoutRecords(stdoutRecords).find(
      (record) => record.message === "plane_project_pages_read_failed"
    );

    expect(response?.status).toBe(202);
    expect(failedLog).toEqual({
      message: "plane_project_pages_read_failed",
      deliveryId: "44444444-4444-4444-8444-444444444444",
      status: "failed",
      projectId: "55555555-5555-4555-8555-555555555555",
      workspaceSlug: "demo",
      error: "database unavailable",
    });
    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);
  });

  it("does not read project pages for non-issue events", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });
    const rawBody = JSON.stringify({
      event: "project",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: { id: "33333333-3333-4333-8333-333333333333" },
      activity: { field: null },
    });

    const response = await app.handle(createSignedRequest(rawBody, "project"));

    expect(response.status).toBe(202);
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
  });

  it("does not read project pages for issue actions other than create or created", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });
    const rawBody = JSON.stringify({
      event: "issue",
      action: "updated",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        project_id: "55555555-5555-4555-8555-555555555555",
      },
      activity: { field: null },
    });

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
  });
  it("accepts issue create action and reads project pages", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const { jobs, scheduleOmpJob } = createCapturedScheduler();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
      scheduleOmpJob,
    });
    const rawBody = JSON.stringify({
      event: "issue",
      action: "create",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        project_id: "55555555-5555-4555-8555-555555555555",
      },
      activity: { field: null },
    });

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
    expect(listCalls).toEqual([]);
    expect(updateCalls).toEqual([]);
    expect(jobs).toHaveLength(1);

    await jobs[0]?.();

    expect(listCalls).toEqual([
      {
        projectId: "55555555-5555-4555-8555-555555555555",
        workspaceSlug: "demo",
      },
    ]);
    expect(updateCalls).toEqual([]);
  });

  it("accepts a signed Plane delivery without workspace_slug", async () => {
    const rawBody = JSON.stringify({
      event: "issue",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      data: { id: "33333333-3333-4333-8333-333333333333" },
      activity: { field: null },
    });
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({
      ok: true,
      deliveryId: "44444444-4444-4444-8444-444444444444",
      event: "issue",
      action: "created",
    });
  });

  it("rejects an invalid signature", async () => {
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
        body: issueCreatedBody,
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_signature" });
  });

  it("rejects a mismatched event header", async () => {
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(
      createSignedRequest(issueCreatedBody, "project")
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "event_header_mismatch" });
  });

  it("rejects an unknown Plane event", async () => {
    const rawBody = JSON.stringify({
      event: "unknown",
      action: "created",
      webhook_id: "11111111-1111-4111-8111-111111111111",
      workspace_id: "22222222-2222-4222-8222-222222222222",
      workspace_slug: "demo",
      data: { id: "33333333-3333-4333-8333-333333333333" },
      activity: { field: null },
    });
    const app = createPlaneWebhookApp({ secret, logPayloads: false });

    const response = await app.handle(createSignedRequest(rawBody, "unknown"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_payload" });
  });
});
