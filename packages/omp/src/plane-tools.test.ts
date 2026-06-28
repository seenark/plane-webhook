import { describe, expect, it } from "bun:test";
import type { CustomTool } from "@oh-my-pi/pi-coding-agent";
import type {
  PlaneProjectPage,
  PlaneProjectPagesStore,
} from "@plane-webhook/plane-postgres";
import {
  createPlaneApiClient,
  createPlaneOmpTools,
  type PlaneApiClient,
} from "./plane-tools";

const projectId = "22222222-2222-4222-8222-222222222222";
const pageId = "33333333-3333-4333-8333-333333333333";

type FetchLike = (
  input: Request | string | URL,
  init?: RequestInit
) => Promise<Response>;

const createFakePage = (
  overrides: Partial<PlaneProjectPage> = {}
): PlaneProjectPage => ({
  access: 0,
  archivedAt: null,
  createdAt: "2026-06-28T00:00:00.000Z",
  descriptionHtml: "<p>Project page</p>",
  descriptionStripped: "Project page",
  id: pageId,
  isLocked: false,
  name: "PROJECT",
  updatedAt: "2026-06-28T00:00:00.000Z",
  ...overrides,
});

const getTool = (tools: CustomTool[], name: string): CustomTool => {
  const tool = tools.find((entry) => entry.name === name);

  if (!tool) {
    throw new Error(`Missing tool ${name}`);
  }

  return tool;
};

describe("createPlaneApiClient", () => {
  it("sends X-Api-Key, normalizes api v1 paths, appends query params, and parses JSON", async () => {
    const requests: Array<{
      headers: Headers;
      init?: RequestInit;
      url: string;
    }> = [];
    const fetchFn: FetchLike = (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      requests.push({
        url,
        init,
        headers: new Headers(init?.headers),
      });

      return Promise.resolve(
        new Response(JSON.stringify({ results: [{ id: "project-1" }] }), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8" },
        })
      );
    };

    const client = createPlaneApiClient({
      baseUrl: "https://plane.codesook.dev/",
      apiKey: "plane_api_test",
      fetch: fetchFn,
    });

    const result = await client.request({
      method: "GET",
      path: "workspaces/demo/projects/",
      query: {
        per_page: 10,
        expand: "members",
      },
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(
      "https://plane.codesook.dev/api/v1/workspaces/demo/projects/?per_page=10&expand=members"
    );
    expect(requests[0]?.headers.get("accept")).toBe("application/json");
    expect(requests[0]?.headers.get("x-api-key")).toBe("plane_api_test");
    expect(result).toEqual({
      method: "GET",
      ok: true,
      path: "/api/v1/workspaces/demo/projects/",
      response: { results: [{ id: "project-1" }] },
      status: 200,
      url: "https://plane.codesook.dev/api/v1/workspaces/demo/projects/?per_page=10&expand=members",
    });
  });
});

describe("createPlaneOmpTools", () => {
  it("marks GET as read and POST as write", () => {
    const apiClient: PlaneApiClient = {
      request: () =>
        Promise.resolve({
          method: "GET",
          ok: true,
          path: "/api/v1/workspaces/demo/projects/",
          response: {},
          status: 200,
          url: "https://plane.codesook.dev/api/v1/workspaces/demo/projects/",
        }),
    };

    const tool = getTool(
      createPlaneOmpTools({ apiClient }),
      "plane_api_request"
    );

    if (typeof tool.approval !== "function") {
      throw new Error("Expected dynamic approval function");
    }

    expect(
      tool.approval({ method: "GET", path: "workspaces/demo/projects/" })
    ).toBe("read");
    expect(
      tool.approval({ method: "POST", path: "workspaces/demo/projects/" })
    ).toBe("write");
  });

  it("rejects absolute urls without calling fetch", async () => {
    let callCount = 0;
    const fetchFn: FetchLike = () => {
      callCount += 1;
      return Promise.resolve(new Response(null, { status: 204 }));
    };
    const apiClient = createPlaneApiClient({
      baseUrl: "https://plane.codesook.dev",
      apiKey: "plane_api_test",
      fetch: fetchFn,
    });

    const tool = getTool(
      createPlaneOmpTools({ apiClient }),
      "plane_api_request"
    );
    const result = await tool.execute(
      "tool-call-1",
      { method: "GET", path: "https://evil.example/api/v1/projects/" },
      undefined,
      {} as never
    );

    expect(callCount).toBe(0);
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: "text",
      text: "Invalid Plane API path: absolute URLs are not allowed",
    });
    expect(result.details).toEqual({
      code: "plane_api_path_invalid",
      path: "https://evil.example/api/v1/projects/",
    });
  });

  it("returns tool errors for non-2xx plane responses", async () => {
    const fetchFn: FetchLike = () =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: "validation error" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        })
      );
    const apiClient = createPlaneApiClient({
      baseUrl: "https://plane.codesook.dev",
      apiKey: "plane_api_test",
      fetch: fetchFn,
    });

    const tool = getTool(
      createPlaneOmpTools({ apiClient }),
      "plane_api_request"
    );
    const result = await tool.execute(
      "tool-call-2",
      {
        method: "POST",
        path: "workspaces/demo/projects/",
        body: { name: "Demo" },
      },
      undefined,
      {} as never
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: "text",
      text: "Plane API POST /api/v1/workspaces/demo/projects/ returned HTTP 400",
    });
    expect(result.details).toEqual({
      method: "POST",
      ok: false,
      path: "/api/v1/workspaces/demo/projects/",
      response: { detail: "validation error" },
      status: 400,
      url: "https://plane.codesook.dev/api/v1/workspaces/demo/projects/",
    });
  });

  it("lists project pages from the configured store", async () => {
    const pages = [createFakePage()];
    const calls: Array<{ projectId: string; workspaceSlug: string | null }> =
      [];
    const projectPagesStore: PlaneProjectPagesStore = {
      close: () => Promise.resolve(),
      listProjectPages: (input: {
        projectId: string;
        workspaceSlug?: string | null;
      }) => {
        calls.push({
          projectId: input.projectId,
          workspaceSlug: input.workspaceSlug ?? null,
        });
        return Promise.resolve(pages);
      },
      updateProjectPage: () => Promise.resolve(createFakePage()),
    };

    const tool = getTool(
      createPlaneOmpTools({ projectPagesStore }),
      "plane_list_project_pages"
    );
    const result = await tool.execute(
      "tool-call-3",
      { projectId, workspaceSlug: "demo" },
      undefined,
      {} as never
    );

    expect(calls).toEqual([{ projectId, workspaceSlug: "demo" }]);
    expect(result.content[0]).toEqual({
      type: "text",
      text: "Found 1 Plane project page(s).",
    });
    expect(result.details).toEqual({ pages });
  });

  it("rejects empty project page updates before calling the store", async () => {
    let updateCalls = 0;
    const projectPagesStore: PlaneProjectPagesStore = {
      close: () => Promise.resolve(),
      listProjectPages: () => Promise.resolve([]),
      updateProjectPage: () => {
        updateCalls += 1;
        return Promise.resolve(createFakePage());
      },
    };

    const tool = getTool(
      createPlaneOmpTools({ projectPagesStore }),
      "plane_update_project_page"
    );
    const result = await tool.execute(
      "tool-call-4",
      { pageId, projectId },
      undefined,
      {} as never
    );

    expect(updateCalls).toBe(0);
    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: "text",
      text: "Plane project page update requires name or descriptionHtml.",
    });
    expect(result.details).toEqual({ code: "plane_project_page_update_empty" });
  });

  it("maps locked page store errors to tool errors", async () => {
    const projectPagesStore: PlaneProjectPagesStore = {
      close: () => Promise.resolve(),
      listProjectPages: () => Promise.resolve([]),
      updateProjectPage: () =>
        Promise.reject(new Error("plane_project_page_locked")),
    };

    const tool = getTool(
      createPlaneOmpTools({ projectPagesStore }),
      "plane_update_project_page"
    );
    const result = await tool.execute(
      "tool-call-5",
      { pageId, projectId, descriptionHtml: "<p>Updated</p>" },
      undefined,
      {} as never
    );

    expect(result.isError).toBe(true);
    expect(result.content[0]).toEqual({
      type: "text",
      text: "Plane project page is locked and cannot be updated.",
    });
  });

  it("registers tools only for available dependencies", () => {
    const apiClient: PlaneApiClient = {
      request: () =>
        Promise.resolve({
          method: "GET",
          ok: true,
          path: "/api/v1/workspaces/demo/projects/",
          response: {},
          status: 200,
          url: "https://plane.codesook.dev/api/v1/workspaces/demo/projects/",
        }),
    };
    const projectPagesStore: PlaneProjectPagesStore = {
      close: () => Promise.resolve(),
      listProjectPages: () => Promise.resolve([]),
      updateProjectPage: () => Promise.resolve(createFakePage()),
    };

    expect(createPlaneOmpTools({})).toEqual([]);
    expect(createPlaneOmpTools({ apiClient }).map((tool) => tool.name)).toEqual(
      ["plane_api_request"]
    );
    expect(
      createPlaneOmpTools({ projectPagesStore }).map((tool) => tool.name)
    ).toEqual(["plane_list_project_pages", "plane_update_project_page"]);
    expect(
      createPlaneOmpTools({ apiClient, projectPagesStore }).map(
        (tool) => tool.name
      )
    ).toEqual([
      "plane_api_request",
      "plane_list_project_pages",
      "plane_update_project_page",
    ]);
  });
});
