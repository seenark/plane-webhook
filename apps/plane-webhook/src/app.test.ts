import { describe, expect, it } from "bun:test";
import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import { createPlaneWebhookApp } from "./app";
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

  it("reads project pages after an issue creation webhook", async () => {
    const { listCalls, store, updateCalls } = createFakeProjectPagesStore();
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
    });

    const response = await app.handle(createSignedRequest(issueCreatedBody));

    expect(response.status).toBe(202);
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
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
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

    const response = await app.handle(createSignedRequest(rawBody));

    expect(response.status).toBe(202);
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
    const app = createPlaneWebhookApp({
      secret,
      logPayloads: false,
      projectPagesStore: store,
    });

    const response = await app.handle(createSignedRequest(issueCreatedBody));

    expect(response.status).toBe(202);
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
