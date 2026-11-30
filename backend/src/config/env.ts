import "dotenv/config";
import { z } from "zod";

const EnvSchema = z.object({
  DEEPSEEK_API_KEY: z.string().trim().min(1, "DEEPSEEK_API_KEY is required."),
  DEEPSEEK_BASE_URL: z.string().url().default("https://api.deepseek.com"),
  DEEPSEEK_MODEL: z.string().trim().min(1).default("deepseek-flash"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  MAX_AGENT_ITERATIONS: z.coerce.number().int().min(1).max(20).default(6),
  MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(50).default(12),
  RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  RETRY_BASE_DELAY_MS: z.coerce.number().int().min(0).max(10000).default(250),
  RETRY_MAX_DELAY_MS: z.coerce.number().int().min(0).max(30000).default(2000),
  RETRY_JITTER_RATIO: z.coerce.number().min(0).max(1).default(0.2),
  TOOL_DEFAULT_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1)
    .max(60000)
    .default(10000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(20),
  RATE_LIMIT_WINDOW_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(60000),
  DEEPSEEK_FALLBACK_MODEL: z.string().trim().default(""),
  AGENT_PERMISSIONS: z
    .string()
    .trim()
    .default(
      "calculation:execute,weather:read,customers:read,notes:write,actions:request",
    ),
  APPROVAL_TTL_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(3600000)
    .default(300000),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => {
      const field = issue.path.join(".") || "environment";
      return `- ${field}: ${issue.message}`;
    })
    .join("\n");

  console.error(`Invalid environment configuration:\n${details}`);
  process.exit(1);
}

export const env = parsed.data;
