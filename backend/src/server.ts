import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { AgentService } from "./agent/agent.service";
import {
  AgentRunRequestSchema,
  ApprovalDecisionSchema,
} from "./agent/agent.types";
import { ApprovalError } from "./agent/approval.store";
import { env } from "./config/env";
import { InMemoryRateLimiter } from "./execution/rate-limiter.service";
import { ToolExecutor } from "./execution/tool-executor.service";
import { ToolValidator } from "./execution/tool-validator.service";
import { FallbackLlmService } from "./llm/fallback-llm.service";
import { DeepSeekLlmService } from "./llm/llm.service";
import { createDefaultToolRegistry } from "./tools/tools.registry";

const MAX_BODY_BYTES = 100_000;

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const retryPolicy = {
  maxAttempts: env.RETRY_MAX_ATTEMPTS,
  baseDelayMs: env.RETRY_BASE_DELAY_MS,
  maxDelayMs: env.RETRY_MAX_DELAY_MS,
  jitterRatio: env.RETRY_JITTER_RATIO,
};
const registry = createDefaultToolRegistry();
const validator = new ToolValidator();
const grantedPermissions = new Set(
  env.AGENT_PERMISSIONS.split(",")
    .map((permission) => permission.trim())
    .filter((permission) => permission.length > 0),
);
const executor = new ToolExecutor(registry, validator, {
  retryPolicy,
  defaultTimeoutMs: env.TOOL_DEFAULT_TIMEOUT_MS,
  grantedPermissions,
});
const primaryLlm = new DeepSeekLlmService({
  apiKey: env.DEEPSEEK_API_KEY,
  baseUrl: env.DEEPSEEK_BASE_URL,
  model: env.DEEPSEEK_MODEL,
  retryPolicy,
});
const fallbackLlm =
  env.DEEPSEEK_FALLBACK_MODEL &&
  env.DEEPSEEK_FALLBACK_MODEL !== env.DEEPSEEK_MODEL
    ? new DeepSeekLlmService({
        apiKey: env.DEEPSEEK_API_KEY,
        baseUrl: env.DEEPSEEK_BASE_URL,
        model: env.DEEPSEEK_FALLBACK_MODEL,
        retryPolicy,
      })
    : null;
const llm = fallbackLlm
  ? new FallbackLlmService(primaryLlm, fallbackLlm)
  : primaryLlm;
const rateLimiter = new InMemoryRateLimiter({
  maxRequests: env.RATE_LIMIT_MAX_REQUESTS,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
});
const agent = new AgentService({
  llm,
  registry,
  executor,
  provider: "deepseek",
  model: env.DEEPSEEK_MODEL,
  limits: {
    maxIterations: env.MAX_AGENT_ITERATIONS,
    maxToolCalls: env.MAX_TOOL_CALLS,
  },
  approvalTtlMs: env.APPROVAL_TTL_MS,
});

async function handleAgentRun(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const clientKey = request.socket.remoteAddress ?? "unknown";
  const rateLimit = rateLimiter.consume(clientKey);

  if (!rateLimit.allowed) {
    throw new HttpError(
      429,
      "rate_limited",
      `Too many agent requests. Retry after ${rateLimit.retryAfterSeconds} seconds.`,
      { retryAfterSeconds: rateLimit.retryAfterSeconds },
      { "retry-after": String(rateLimit.retryAfterSeconds) },
    );
  }

  const contentType = request.headers["content-type"] ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json.",
    );
  }

  const body = await readJsonBody(request);
  const parsed = AgentRunRequestSchema.safeParse(body);

  if (!parsed.success) {
    throw new HttpError(
      400,
      "validation_error",
      "Invalid request body.",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  const result = await agent.run(parsed.data.message);
  sendJson(
    response,
    result.status === "awaiting_approval" ? 202 : 200,
    result,
  );
}

async function handleApprovalDecision(
  request: IncomingMessage,
  response: ServerResponse,
  approvalId: string,
): Promise<void> {
  const contentType = request.headers["content-type"] ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(
      415,
      "unsupported_media_type",
      "Content-Type must be application/json.",
    );
  }

  const body = await readJsonBody(request);
  const parsed = ApprovalDecisionSchema.safeParse(body);

  if (!parsed.success) {
    throw new HttpError(
      400,
      "validation_error",
      "Invalid approval decision.",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  const result = await agent.decideApproval(
    approvalId,
    parsed.data.decision,
  );

  sendJson(
    response,
    result.status === "awaiting_approval" ? 202 : 200,
    result,
  );
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;

    if (size > MAX_BODY_BYTES) {
      throw new HttpError(
        413,
        "payload_too_large",
        "Request body is too large.",
      );
    }

    chunks.push(buffer);
  }

  if (size === 0) {
    throw new HttpError(400, "invalid_json", "Request body is required.");
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "invalid_json", "Request body must be valid JSON.");
  }
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);

  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    ...headers,
  });
  response.end(payload);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "localhost"}`,
    );

    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }

    if (
      request.method === "POST" &&
      url.pathname === "/api/agent/run"
    ) {
      await handleAgentRun(request, response);
      return;
    }

    const approvalMatch = url.pathname.match(
      /^\/api\/agent\/approvals\/([^/]+)$/,
    );

    if (request.method === "POST" && approvalMatch) {
      await handleApprovalDecision(
        request,
        response,
        decodeURIComponent(approvalMatch[1]!),
      );
      return;
    }

    sendJson(response, 404, {
      error: {
        code: "not_found",
        message: "Route not found.",
      },
    });
  } catch (error) {
    if (response.headersSent) {
      return;
    }

    if (error instanceof ApprovalError) {
      sendJson(response, error.statusCode, {
        error: {
          code: error.code,
          message: error.message,
        },
      });
      return;
    }

    if (error instanceof HttpError) {
      sendJson(
        response,
        error.statusCode,
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {}),
          },
        },
        error.headers,
      );
      return;
    }

    console.error(
      "Unexpected server error:",
      error instanceof Error ? error.message : error,
    );
    sendJson(response, 500, {
      error: {
        code: "internal_error",
        message: "An unexpected server error occurred.",
      },
    });
  }
});

server.listen(env.PORT, "127.0.0.1", () => {
  console.log(
    `Tool Calling Playground backend listening on http://127.0.0.1:${env.PORT}`,
  );
  console.log(
    `Provider: DeepSeek | Model: ${env.DEEPSEEK_MODEL}` +
      (fallbackLlm
        ? ` | Fallback model: ${env.DEEPSEEK_FALLBACK_MODEL}`
        : ""),
  );
});

function shutdown(): void {
  server.close(() => {
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
