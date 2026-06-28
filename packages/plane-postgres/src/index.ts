import { Pool } from "pg";
import { z } from "zod";

export interface PlaneProjectPage {
  access: number;
  archivedAt: string | null;
  createdAt: string;
  descriptionHtml: string;
  descriptionStripped: string | null;
  id: string;
  isLocked: boolean;
  name: string;
  updatedAt: string;
}

export interface ListProjectPagesInput {
  projectId: string;
  workspaceSlug?: string | null;
}

export interface UpdateProjectPageInput {
  descriptionHtml?: string;
  name?: string;
  pageId: string;
  projectId: string;
  workspaceSlug?: string | null;
}

export interface PlaneProjectPagesStore {
  close(): Promise<void>;
  listProjectPages(input: ListProjectPagesInput): Promise<PlaneProjectPage[]>;
  updateProjectPage(input: UpdateProjectPageInput): Promise<PlaneProjectPage>;
}

export type QueryFn = (
  sql: string,
  values: readonly unknown[]
) => Promise<{ rows: unknown[] }>;

const planeProjectPageSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  descriptionHtml: z.string(),
  descriptionStripped: z.string().nullable(),
  access: z.number().int(),
  isLocked: z.boolean(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const pageLockStateSchema = z.object({
  id: z.uuid(),
  isLocked: z.boolean(),
});

const LIST_PROJECT_PAGES_SQL = `
SELECT
  p.id::text AS id,
  p.name AS name,
  p.description_html AS "descriptionHtml",
  p.description_stripped AS "descriptionStripped",
  p.access AS access,
  p.is_locked AS "isLocked",
  p.archived_at::text AS "archivedAt",
  p.created_at::text AS "createdAt",
  p.updated_at::text AS "updatedAt"
FROM pages p
INNER JOIN project_pages pp ON pp.page_id = p.id AND pp.deleted_at IS NULL
INNER JOIN projects pr ON pr.id = pp.project_id AND pr.deleted_at IS NULL
INNER JOIN workspaces w ON w.id = p.workspace_id AND w.deleted_at IS NULL
WHERE pp.project_id = $1::uuid
  AND ($2::text IS NULL OR w.slug = $2)
  AND p.deleted_at IS NULL
  AND p.archived_at IS NULL
  AND p.parent_id IS NULL
ORDER BY p.sort_order ASC, p.created_at DESC
`;

const SELECT_PAGE_LOCK_STATE_SQL = `
SELECT
  p.id::text AS id,
  p.is_locked AS "isLocked"
FROM pages p
INNER JOIN project_pages pp ON pp.page_id = p.id AND pp.deleted_at IS NULL
INNER JOIN projects pr ON pr.id = pp.project_id AND pr.deleted_at IS NULL
INNER JOIN workspaces w ON w.id = p.workspace_id AND w.deleted_at IS NULL
WHERE p.id = $1::uuid
  AND pp.project_id = $2::uuid
  AND ($3::text IS NULL OR w.slug = $3)
  AND p.deleted_at IS NULL
  AND p.archived_at IS NULL
LIMIT 1
`;

const decodeHtmlEntities = (value: string): string =>
  value
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");

const stripHtmlToText = (html: string): string | null => {
  const withoutTags = html.replaceAll(/<[^>]*>/g, " ");
  const decoded = decodeHtmlEntities(withoutTags);
  const collapsed = decoded.replaceAll(/\s+/g, " ").trim();

  return collapsed.length > 0 ? collapsed : null;
};

const parsePlaneProjectPage = (row: unknown): PlaneProjectPage =>
  planeProjectPageSchema.parse(row);

const buildUpdateProjectPageSql = (
  input: UpdateProjectPageInput
): { sql: string; values: readonly unknown[] } => {
  const values: unknown[] = [
    input.pageId,
    input.projectId,
    input.workspaceSlug ?? null,
  ];
  const setClauses = ["updated_at = NOW()"];

  if (input.name !== undefined) {
    values.push(input.name);
    setClauses.push(`name = $${values.length}`);
  }

  if (input.descriptionHtml !== undefined) {
    values.push(input.descriptionHtml);
    setClauses.push(`description_html = $${values.length}`);
    values.push(stripHtmlToText(input.descriptionHtml));
    setClauses.push(`description_stripped = $${values.length}`);
  }

  return {
    sql: `
UPDATE pages p
SET ${setClauses.join(", ")}
FROM project_pages pp, projects pr, workspaces w
WHERE p.id = $1::uuid
  AND pp.page_id = p.id
  AND pp.deleted_at IS NULL
  AND pr.id = pp.project_id
  AND pr.deleted_at IS NULL
  AND w.id = p.workspace_id
  AND w.deleted_at IS NULL
  AND pp.project_id = $2::uuid
  AND ($3::text IS NULL OR w.slug = $3)
  AND p.deleted_at IS NULL
  AND p.archived_at IS NULL
RETURNING
  p.id::text AS id,
  p.name AS name,
  p.description_html AS "descriptionHtml",
  p.description_stripped AS "descriptionStripped",
  p.access AS access,
  p.is_locked AS "isLocked",
  p.archived_at::text AS "archivedAt",
  p.created_at::text AS "createdAt",
  p.updated_at::text AS "updatedAt"
`,
    values,
  };
};

export const createPlaneProjectPagesStoreFromQuery = (
  query: QueryFn,
  close: () => Promise<void> = () => Promise.resolve()
): PlaneProjectPagesStore => ({
  async listProjectPages(input) {
    const result = await query(LIST_PROJECT_PAGES_SQL, [
      input.projectId,
      input.workspaceSlug ?? null,
    ]);

    return result.rows.map(parsePlaneProjectPage);
  },
  async updateProjectPage(input) {
    if (input.name === undefined && input.descriptionHtml === undefined) {
      throw new Error("plane_project_page_update_empty");
    }

    const pageStateResult = await query(SELECT_PAGE_LOCK_STATE_SQL, [
      input.pageId,
      input.projectId,
      input.workspaceSlug ?? null,
    ]);
    const pageStateRow = pageStateResult.rows[0];

    if (!pageStateRow) {
      throw new Error("plane_project_page_not_found");
    }

    const pageState = pageLockStateSchema.parse(pageStateRow);

    if (pageState.isLocked) {
      throw new Error("plane_project_page_locked");
    }

    const updateQuery = buildUpdateProjectPageSql(input);
    const updateResult = await query(updateQuery.sql, updateQuery.values);
    const updatedRow = updateResult.rows[0];

    if (!updatedRow) {
      throw new Error("plane_project_page_not_found");
    }

    // Direct row updates intentionally do not write page_versions/page_logs or
    // trigger Plane's page_transaction Celery task. This package stays isolated
    // from the Plane app/runtime and only exposes explicit DB primitives.
    return parsePlaneProjectPage(updatedRow);
  },
  close,
});

export const createPlaneProjectPagesStore = (options: {
  connectionString: string;
}): PlaneProjectPagesStore => {
  const pool = new Pool({
    connectionString: options.connectionString,
  });

  return createPlaneProjectPagesStoreFromQuery(
    async (sql, values) => pool.query(sql, [...values]),
    async () => {
      await pool.end();
    }
  );
};
