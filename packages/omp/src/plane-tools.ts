import type {
  CustomTool,
  ToolApprovalDecision,
} from "@oh-my-pi/pi-coding-agent";
import type { PlaneProjectPagesStore } from "@plane-webhook/plane-postgres";
import { z } from "zod";

export type PlaneApiMethod = "GET" | "POST" | "PATCH" | "DELETE";

type FetchLike = (
  input: Request | string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface PlaneApiRequestInput {
  body?: unknown;
  method: PlaneApiMethod;
  path: string;
  query?: Record<
    string,
    boolean | null | number | string | Array<boolean | number | string>
  >;
}

export interface PlaneApiClientOptions {
  apiKey: string;
  baseUrl: string;
  fetch?: FetchLike;
}

export interface PlaneApiResponseDetails {
  method: PlaneApiMethod;
  ok: boolean;
  path: string;
  response: unknown;
  status: number;
  url: string;
}

export interface PlaneApiClient {
  request(
    input: PlaneApiRequestInput,
    signal?: AbortSignal
  ): Promise<PlaneApiResponseDetails>;
}

export interface CreatePlaneOmpToolsOptions {
  apiClient?: PlaneApiClient;
  projectPagesStore?: PlaneProjectPagesStore;
}

const planeApiMethodSchema = z.enum(["GET", "POST", "PATCH", "DELETE"]);
const planeApiQueryValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.union([z.string(), z.number(), z.boolean()])),
]);
const planeApiRequestSchema = z.object({
  body: z.unknown().optional(),
  method: planeApiMethodSchema,
  path: z.string().min(1),
  query: z.record(z.string(), planeApiQueryValueSchema).optional(),
});
const planeListProjectPagesSchema = z.object({
  projectId: z.uuid(),
  workspaceSlug: z.string().min(1).optional(),
});
const planeUpdateProjectPageSchema = z.object({
  descriptionHtml: z.string().optional(),
  name: z.string().min(1).optional(),
  pageId: z.uuid(),
  projectId: z.uuid(),
  workspaceSlug: z.string().min(1).optional(),
});
const planeProjectPageErrorMessages = {
  plane_project_page_locked:
    "Plane project page is locked and cannot be updated.",
  plane_project_page_not_found:
    "Plane project page was not found for the supplied project/workspace.",
  plane_project_page_update_empty:
    "Plane project page update requires name or descriptionHtml.",
} as const;

type PlaneProjectPageErrorCode = keyof typeof planeProjectPageErrorMessages;

type PlaneApiPathNormalizationResult = { path: string } | { reason: string };
const ABSOLUTE_URL_PATTERN = /^[a-z][a-z\d+.-]*:/iu;
const PATH_SUFFIX_PATTERN = /[?#]/u;
const TRAILING_SLASHES_PATTERN = /\/+$/u;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const normalizePlaneApiPath = (
  rawPath: string
): PlaneApiPathNormalizationResult => {
  if (ABSOLUTE_URL_PATTERN.test(rawPath)) {
    return { reason: "absolute URLs are not allowed" };
  }

  if (rawPath.startsWith("//")) {
    return { reason: "protocol-relative URLs are not allowed" };
  }

  const trimmedPath = rawPath.trim();

  if (trimmedPath.length === 0) {
    return { reason: "path must not be empty" };
  }

  const suffixIndex = trimmedPath.search(PATH_SUFFIX_PATTERN);
  const pathname =
    suffixIndex === -1 ? trimmedPath : trimmedPath.slice(0, suffixIndex);
  const suffix = suffixIndex === -1 ? "" : trimmedPath.slice(suffixIndex);

  if (suffix.startsWith("#") || suffix.includes("#")) {
    return { reason: "hash fragments are not allowed" };
  }

  const parsedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;

  if (parsedPath.split("/").includes("..")) {
    return { reason: "path traversal is not allowed" };
  }

  const normalizedPath = parsedPath.startsWith("/api/v1/")
    ? parsedPath
    : `/api/v1${parsedPath}`;

  if (!normalizedPath.startsWith("/api/v1/")) {
    return { reason: "path must stay under /api/v1/" };
  }

  return { path: `${normalizedPath}${suffix}` };
};

const appendPlaneApiQuery = (
  url: URL,
  query: PlaneApiRequestInput["query"]
): void => {
  if (!query) {
    return;
  }

  for (const [key, rawValue] of Object.entries(query)) {
    if (rawValue === null) {
      continue;
    }

    if (Array.isArray(rawValue)) {
      for (const entry of rawValue) {
        url.searchParams.append(key, String(entry));
      }
      continue;
    }

    url.searchParams.append(key, String(rawValue));
  }
};

const parsePlaneApiResponse = (response: Response): Promise<unknown> => {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";

  if (contentType.includes("application/json")) {
    return response.json();
  }

  return response.text();
};

const formatTextContent = (text: string) => [{ type: "text" as const, text }];

const isPlaneApiRead = (args: unknown): boolean =>
  isPlainObject(args) && args.method === "GET";

const getPlaneApiRequestApproval = (args: unknown): ToolApprovalDecision =>
  isPlaneApiRead(args) ? "read" : "write";

const formatPlaneApiRequestApprovalDetails = (
  args: unknown
): string[] | undefined => {
  if (!isPlainObject(args)) {
    return;
  }

  const lines: string[] = [];

  if (typeof args.method === "string") {
    lines.push(`Method: ${args.method}`);
  }

  if (typeof args.path === "string") {
    lines.push(`Path: ${args.path}`);
  }

  return lines.length > 0 ? lines : undefined;
};

const createPlaneApiPathErrorResult = (
  path: string,
  reason: string
): {
  content: Array<{ type: "text"; text: string }>;
  details: { code: "plane_api_path_invalid"; path: string };
  isError: true;
} => ({
  content: formatTextContent(`Invalid Plane API path: ${reason}`),
  details: {
    code: "plane_api_path_invalid",
    path,
  },
  isError: true,
});

const getPlaneProjectPageErrorCode = (
  error: unknown
): PlaneProjectPageErrorCode | null => {
  if (!(error instanceof Error)) {
    return null;
  }

  return error.message in planeProjectPageErrorMessages
    ? (error.message as PlaneProjectPageErrorCode)
    : null;
};

export const createPlaneApiClient = (
  options: PlaneApiClientOptions
): PlaneApiClient => {
  const baseUrl = options.baseUrl.replace(TRAILING_SLASHES_PATTERN, "");
  const fetchFn = options.fetch ?? fetch;

  return {
    async request(input, signal) {
      const normalizedPathResult = normalizePlaneApiPath(input.path);

      if ("reason" in normalizedPathResult) {
        throw new Error(
          `Invalid Plane API path: ${normalizedPathResult.reason}`
        );
      }

      const url = new URL(normalizedPathResult.path, `${baseUrl}/`);
      appendPlaneApiQuery(url, input.query);

      const headers = new Headers({
        Accept: "application/json",
        "X-Api-Key": options.apiKey,
      });
      const init: RequestInit = {
        method: input.method,
        headers,
        signal,
      };

      if (input.method !== "GET" && input.body !== undefined) {
        headers.set("Content-Type", "application/json");
        init.body = JSON.stringify(input.body);
      }

      const response = await fetchFn(url, init);
      const responseBody = await parsePlaneApiResponse(response);

      return {
        method: input.method,
        ok: response.ok,
        path: normalizedPathResult.path,
        response: responseBody,
        status: response.status,
        url: url.toString(),
      };
    },
  };
};

export const createPlaneOmpTools = (
  options: CreatePlaneOmpToolsOptions
): CustomTool[] => {
  const tools: CustomTool[] = [];
  const apiClient = options.apiClient;
  const projectPagesStore = options.projectPagesStore;

  if (apiClient) {
    const planeApiRequestTool: CustomTool<
      typeof planeApiRequestSchema,
      PlaneApiResponseDetails | { code: "plane_api_path_invalid"; path: string }
    > = {
      name: "plane_api_request",
      label: "Plane API Request",
      description:
        "Call Plane's /api/v1 external API with the configured X-Api-Key. Use for Plane projects, work-items, cycles, modules, states, labels, members, comments, links, activities, relations, and other /api/v1 resources.",
      parameters: planeApiRequestSchema,
      approval: getPlaneApiRequestApproval,
      formatApprovalDetails: formatPlaneApiRequestApprovalDetails,
      async execute(_toolCallId, params, _onUpdate, _ctx, signal) {
        const normalizedPathResult = normalizePlaneApiPath(params.path);

        if ("reason" in normalizedPathResult) {
          return createPlaneApiPathErrorResult(
            params.path,
            normalizedPathResult.reason
          );
        }

        const details = await apiClient.request(
          {
            body: params.body,
            method: params.method,
            path: normalizedPathResult.path,
            query: params.query,
          },
          signal
        );

        if (!details.ok) {
          return {
            content: formatTextContent(
              `Plane API ${details.method} ${details.path} returned HTTP ${details.status}`
            ),
            details,
            isError: true,
          };
        }

        return {
          content: formatTextContent(
            `Plane API ${details.method} ${details.path} returned HTTP ${details.status}.`
          ),
          details,
        };
      },
    };

    tools.push(planeApiRequestTool);
  }

  if (projectPagesStore) {
    const planeListProjectPagesTool: CustomTool<
      typeof planeListProjectPagesSchema,
      { pages: Awaited<ReturnType<PlaneProjectPagesStore["listProjectPages"]>> }
    > = {
      name: "plane_list_project_pages",
      label: "Plane List Project Pages",
      description:
        "List active top-level Plane project pages from the configured Plane Postgres store.",
      parameters: planeListProjectPagesSchema,
      approval: "read",
      async execute(_toolCallId, params) {
        const pages = await projectPagesStore.listProjectPages({
          projectId: params.projectId,
          workspaceSlug: params.workspaceSlug ?? null,
        });

        return {
          content: formatTextContent(
            `Found ${pages.length} Plane project page(s).`
          ),
          details: { pages },
        };
      },
    };

    const planeUpdateProjectPageTool: CustomTool<
      typeof planeUpdateProjectPageSchema,
      | { code: PlaneProjectPageErrorCode }
      | {
          page: Awaited<
            ReturnType<PlaneProjectPagesStore["updateProjectPage"]>
          >;
        }
    > = {
      name: "plane_update_project_page",
      label: "Plane Update Project Page",
      description:
        "Rename or update the HTML description for one unlocked Plane project page in the configured Plane Postgres store.",
      parameters: planeUpdateProjectPageSchema,
      approval: "write",
      formatApprovalDetails(args) {
        if (!isPlainObject(args)) {
          return;
        }

        const lines: string[] = [];

        if (typeof args.projectId === "string") {
          lines.push(`Project ID: ${args.projectId}`);
        }

        if (typeof args.pageId === "string") {
          lines.push(`Page ID: ${args.pageId}`);
        }

        if (typeof args.workspaceSlug === "string") {
          lines.push(`Workspace: ${args.workspaceSlug}`);
        }

        return lines.length > 0 ? lines : undefined;
      },
      async execute(_toolCallId, params) {
        if (params.name === undefined && params.descriptionHtml === undefined) {
          return {
            content: formatTextContent(
              planeProjectPageErrorMessages.plane_project_page_update_empty
            ),
            details: { code: "plane_project_page_update_empty" },
            isError: true,
          };
        }

        try {
          // Direct row updates intentionally do not write page_versions/page_logs or
          // trigger Plane's page_transaction Celery task. This tool stays scoped to
          // the explicit DB primitive exposed by PlaneProjectPagesStore.
          const page = await projectPagesStore.updateProjectPage({
            descriptionHtml: params.descriptionHtml,
            name: params.name,
            pageId: params.pageId,
            projectId: params.projectId,
            workspaceSlug: params.workspaceSlug ?? null,
          });

          return {
            content: formatTextContent(
              `Updated Plane project page ${page.name}.`
            ),
            details: { page },
          };
        } catch (error) {
          const code = getPlaneProjectPageErrorCode(error);

          if (!code) {
            throw error;
          }

          return {
            content: formatTextContent(planeProjectPageErrorMessages[code]),
            details: { code },
            isError: true,
          };
        }
      },
    };

    tools.push(planeListProjectPagesTool, planeUpdateProjectPageTool);
  }

  return tools;
};
