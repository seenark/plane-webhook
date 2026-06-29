import "dotenv/config";
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    PLANE_WEBHOOK_SECRET: z.string().min(1),
    PLANE_WEBHOOK_HOST: z.string().min(1).default("127.0.0.1"),
    PLANE_WEBHOOK_PORT: z.coerce
      .number()
      .int()
      .min(1)
      .max(65_535)
      .default(3001),
    PLANE_WEBHOOK_LOG_PAYLOADS: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    PLANE_WEBHOOK_UI_ORIGIN: z.url().default("http://127.0.0.1:5173"),
    PLANE_WEBHOOK_READ_PROJECT_PAGES: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
    PLANE_POSTGRES_DATABASE_URL: z.url().optional(),
    PLANE_API_BASE_URL: z.url().optional(),
    PLANE_API_KEY: z.string().min(1).optional(),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
  },
  runtimeEnv: process.env,
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  emptyStringAsUndefined: true,
});
