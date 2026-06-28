import { describe, expect, it } from "bun:test";
import {
  createPlaneProjectPagesStoreFromQuery,
  type PlaneProjectPage,
} from "./index";

describe("createPlaneProjectPagesStoreFromQuery", () => {
  it("lists project pages from the target project and workspace", async () => {
    const rows = [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "Project overview",
        descriptionHtml: "<p>Hello</p>",
        descriptionStripped: "Hello",
        access: 0,
        isLocked: false,
        archivedAt: null,
        createdAt: "2026-06-28T00:00:00.000Z",
        updatedAt: "2026-06-28T01:00:00.000Z",
      },
    ] satisfies PlaneProjectPage[];
    const calls: { sql: string; values: readonly unknown[] }[] = [];
    const store = createPlaneProjectPagesStoreFromQuery((sql, values) => {
      calls.push({ sql, values });
      return Promise.resolve({ rows });
    });

    const result = await store.listProjectPages({
      projectId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
    });

    expect(result).toEqual(rows);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.values).toEqual([
      "22222222-2222-4222-8222-222222222222",
      "demo",
    ]);
    expect(calls[0]?.sql).toContain("FROM pages p");
    expect(calls[0]?.sql).toContain(
      "ORDER BY p.sort_order ASC, p.created_at DESC"
    );
  });

  it("returns an empty list when no project pages match", async () => {
    const store = createPlaneProjectPagesStoreFromQuery(async () => ({
      rows: [],
    }));

    await expect(
      store.listProjectPages({
        projectId: "22222222-2222-4222-8222-222222222222",
      })
    ).resolves.toEqual([]);
  });

  it("rejects page updates without any changed fields", async () => {
    const store = createPlaneProjectPagesStoreFromQuery(async () => ({
      rows: [],
    }));

    await expect(
      store.updateProjectPage({
        pageId: "11111111-1111-4111-8111-111111111111",
        projectId: "22222222-2222-4222-8222-222222222222",
      })
    ).rejects.toThrow("plane_project_page_update_empty");
  });

  it("rejects updates to locked pages", async () => {
    const store = createPlaneProjectPagesStoreFromQuery(async () => ({
      rows: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          isLocked: true,
        },
      ],
    }));

    await expect(
      store.updateProjectPage({
        pageId: "11111111-1111-4111-8111-111111111111",
        projectId: "22222222-2222-4222-8222-222222222222",
        descriptionHtml: "<p>Hello</p>",
      })
    ).rejects.toThrow("plane_project_page_locked");
  });

  it("updates description html and stripped text for one explicit page", async () => {
    const calls: { sql: string; values: readonly unknown[] }[] = [];
    const updatedPage = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Project overview",
      descriptionHtml: "<p>Hello&nbsp;&amp; bye</p>",
      descriptionStripped: "Hello & bye",
      access: 0,
      isLocked: false,
      archivedAt: null,
      createdAt: "2026-06-28T00:00:00.000Z",
      updatedAt: "2026-06-28T01:00:00.000Z",
    } satisfies PlaneProjectPage;
    const store = createPlaneProjectPagesStoreFromQuery((sql, values) => {
      calls.push({ sql, values });

      if (calls.length === 1) {
        return Promise.resolve({
          rows: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              isLocked: false,
            },
          ],
        });
      }

      return Promise.resolve({ rows: [updatedPage] });
    });

    const result = await store.updateProjectPage({
      pageId: "11111111-1111-4111-8111-111111111111",
      projectId: "22222222-2222-4222-8222-222222222222",
      workspaceSlug: "demo",
      descriptionHtml: "<p>Hello&nbsp;&amp; bye</p>",
    });

    expect(result).toEqual(updatedPage);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.values).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "demo",
    ]);
    expect(calls[1]?.sql).toContain("description_html = $4");
    expect(calls[1]?.sql).toContain("description_stripped = $5");
    expect(calls[1]?.sql).toContain("updated_at = NOW()");
    expect(calls[1]?.values).toEqual([
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "demo",
      "<p>Hello&nbsp;&amp; bye</p>",
      "Hello & bye",
    ]);
  });
});
