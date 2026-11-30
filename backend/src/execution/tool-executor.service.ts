import type { ToolRegistry } from "../tools/tools.registry";
import {
  ToolExecutionError,
  ToolTimeoutError,
  TransientToolExecutionError,
} from "../tools/tools.types";
import type {
  ExecutionError,
  ToolCallRecord,
  TraceRecorder,
} from "./execution.types";
import {
  DEFAULT_RETRY_POLICY,
  computeBackoffDelay,
  sleep,
  type RetryPolicy,
} from "./retry";
import { ToolValidator } from "./tool-validator.service";

export interface ToolCallRequest {
  toolCallId: string;
  toolName: string;
  rawArguments: string;
  iteration: number;
  approvalGranted?: boolean;
  approvalRejected?: boolean;
}

export interface ToolExecutorOptions {
  retryPolicy?: RetryPolicy;
  defaultTimeoutMs?: number;
  grantedPermissions?: ReadonlySet<string>;
}

export class ToolExecutor {
  private readonly retryPolicy: RetryPolicy;
  private readonly defaultTimeoutMs: number;
  private readonly grantedPermissions?: ReadonlySet<string>;

  constructor(
    private readonly registry: ToolRegistry,
    private readonly validator: ToolValidator,
    options: ToolExecutorOptions = {},
  ) {
    this.retryPolicy = options.retryPolicy ?? DEFAULT_RETRY_POLICY;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 10_000;
    this.grantedPermissions = options.grantedPermissions;
  }

  /**
   * Executes a batch of tool calls concurrently. Calls within one model
   * response are independent by contract; dependency between calls must be
   * expressed by another model iteration.
   */
  async executeBatch(
    requests: ToolCallRequest[],
    recordTrace: TraceRecorder,
  ): Promise<ToolCallRecord[]> {
    const settled = await Promise.allSettled(
      requests.map((request) => this.execute(request, recordTrace)),
    );

    return settled.map((outcome, index) => {
      if (outcome.status === "fulfilled") {
        return outcome.value;
      }

      const request = requests[index]!;
      const error: ExecutionError = {
        category: "internal_error",
        message: "The tool execution failed unexpectedly.",
        retryable: false,
      };
      const now = new Date().toISOString();
      const record: ToolCallRecord = {
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        rawArguments: request.rawArguments,
        arguments: null,
        status: "failed",
        error,
        iteration: request.iteration,
        retryCount: 0,
        validationTimeMs: 0,
        executionTimeMs: 0,
        startedAt: now,
        finishedAt: now,
      };

      recordTrace({
        type: "tool_result",
        iteration: request.iteration,
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        status: "failed",
        detail: error.message,
      });

      return record;
    });
  }

  async execute(
    request: ToolCallRequest,
    recordTrace: TraceRecorder,
  ): Promise<ToolCallRecord> {
    const startedAt = new Date().toISOString();
    const tool = this.registry.get(request.toolName);

    if (!tool) {
      const error: ExecutionError = {
        category: "unknown_tool",
        message: `The model requested an unknown tool: ${request.toolName}.`,
        retryable: false,
      };
      const record: ToolCallRecord = {
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        rawArguments: request.rawArguments,
        arguments: null,
        status: "rejected",
        error,
        iteration: request.iteration,
        retryCount: 0,
        validationTimeMs: 0,
        executionTimeMs: 0,
        startedAt,
        finishedAt: new Date().toISOString(),
      };

      recordTrace({
        type: "tool_result",
        iteration: request.iteration,
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        status: record.status,
        detail: error.message,
      });

      return record;
    }

    if (
      tool.permissions &&
      tool.permissions.length > 0 &&
      this.grantedPermissions &&
      !tool.permissions.every((permission) =>
        this.grantedPermissions!.has(permission),
      )
    ) {
      return this.createRejectedRecord(
        request,
        startedAt,
        {
          category: "permission_error",
          message: `Tool "${tool.name}" requires permissions that are not granted to this agent.`,
          retryable: false,
        },
        recordTrace,
      );
    }

    if (tool.requiresApproval && !request.approvalGranted) {
      return this.createRejectedRecord(
        request,
        startedAt,
        {
          category: "permission_error",
          message: request.approvalRejected
            ? "The human approver rejected this action."
            : "The tool requires human approval and was not executed.",
          retryable: false,
        },
        recordTrace,
      );
    }

    const validation = this.validator.parseAndValidate(
      tool,
      request.rawArguments,
    );

    recordTrace({
      type: "tool_validated",
      iteration: request.iteration,
      toolCallId: request.toolCallId,
      toolName: request.toolName,
      status: validation.ok ? "success" : "rejected",
      durationMs: validation.durationMs,
      detail: validation.ok
        ? "Arguments passed JSON parsing and Zod validation."
        : validation.error.message,
    });

    if (!validation.ok) {
      const record: ToolCallRecord = {
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        rawArguments: request.rawArguments,
        arguments: validation.arguments,
        status: "rejected",
        error: validation.error,
        iteration: request.iteration,
        retryCount: 0,
        validationTimeMs: validation.durationMs,
        executionTimeMs: 0,
        startedAt,
        finishedAt: new Date().toISOString(),
      };

      recordTrace({
        type: "tool_result",
        iteration: request.iteration,
        toolCallId: request.toolCallId,
        toolName: request.toolName,
        status: record.status,
        detail: validation.error.message,
      });

      return record;
    }

    const executionStartedAt = performance.now();
    const timeoutMs = tool.timeoutMs ?? this.defaultTimeoutMs;
    let retryCount = 0;
    let attempts = 0;

    while (attempts < this.retryPolicy.maxAttempts) {
      attempts += 1;

      try {
        const execution = Promise.resolve().then(() =>
          tool.execute(validation.arguments),
        );
        const result = await executeWithTimeout(execution, timeoutMs);
        const executionTimeMs = Math.round(
          performance.now() - executionStartedAt,
        );
        const record: ToolCallRecord = {
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          rawArguments: request.rawArguments,
          arguments: validation.arguments,
          status: "success",
          result,
          iteration: request.iteration,
          retryCount,
          validationTimeMs: validation.durationMs,
          executionTimeMs,
          startedAt,
          finishedAt: new Date().toISOString(),
        };

        recordTrace({
          type: "tool_execution",
          iteration: request.iteration,
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          status: "success",
          durationMs: executionTimeMs,
          detail: "Tool executed successfully.",
        });
        recordTrace({
          type: "tool_result",
          iteration: request.iteration,
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          status: "success",
          detail: "Tool result is ready to be returned to the model.",
        });

        return record;
      } catch (error) {
        const isTimeout = error instanceof ToolTimeoutError;
        const isRetryable = error instanceof TransientToolExecutionError;
        const message = safeToolErrorMessage(error);

        if (!isRetryable || attempts >= this.retryPolicy.maxAttempts) {
          const executionTimeMs = Math.round(
            performance.now() - executionStartedAt,
          );
          const executionError: ExecutionError = {
            category: isTimeout ? "timeout" : "tool_execution_error",
            message,
            retryable: isRetryable,
          };
          const status = isTimeout ? "timed_out" : "failed";
          const record: ToolCallRecord = {
            toolCallId: request.toolCallId,
            toolName: request.toolName,
            rawArguments: request.rawArguments,
            arguments: validation.arguments,
            status,
            error: executionError,
            iteration: request.iteration,
            retryCount,
            validationTimeMs: validation.durationMs,
            executionTimeMs,
            startedAt,
            finishedAt: new Date().toISOString(),
          };

          recordTrace({
            type: "tool_execution",
            iteration: request.iteration,
            toolCallId: request.toolCallId,
            toolName: request.toolName,
            status,
            durationMs: executionTimeMs,
            detail: message,
          });
          recordTrace({
            type: "tool_result",
            iteration: request.iteration,
            toolCallId: request.toolCallId,
            toolName: request.toolName,
            status,
            detail: message,
          });

          return record;
        }

        retryCount += 1;
        const delayMs = computeBackoffDelay(attempts, this.retryPolicy);

        recordTrace({
          type: "tool_retry",
          iteration: request.iteration,
          toolCallId: request.toolCallId,
          toolName: request.toolName,
          status: "running",
          durationMs: delayMs,
          detail:
            `Attempt ${attempts} failed; retrying ` +
            `(${attempts + 1}/${this.retryPolicy.maxAttempts}) in ${delayMs} ms. ${message}`,
        });

        await sleep(delayMs);
      }
    }

    throw new Error("Tool execution retry loop exited unexpectedly.");
  }

  private createRejectedRecord(
    request: ToolCallRequest,
    startedAt: string,
    error: ExecutionError,
    recordTrace: TraceRecorder,
  ): ToolCallRecord {
    const record: ToolCallRecord = {
      toolCallId: request.toolCallId,
      toolName: request.toolName,
      rawArguments: request.rawArguments,
      arguments: null,
      status: "rejected",
      error,
      iteration: request.iteration,
      retryCount: 0,
      validationTimeMs: 0,
      executionTimeMs: 0,
      startedAt,
      finishedAt: new Date().toISOString(),
    };

    recordTrace({
      type: "tool_result",
      iteration: request.iteration,
      toolCallId: request.toolCallId,
      toolName: request.toolName,
      status: "rejected",
      detail: error.message,
    });

    return record;
  }
}

function safeToolErrorMessage(error: unknown): string {
  // Only errors explicitly marked as safe are exposed. Unexpected errors could
  // contain internal details, so the model receives a generic message.
  return error instanceof ToolExecutionError
    ? error.message
    : "The tool failed during execution.";
}

function executeWithTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ToolTimeoutError(timeoutMs));
    }, timeoutMs);
  });

  return Promise.race([operation, timeout]).finally(() => {
    if (timer) {
      clearTimeout(timer);
    }
    // If the timeout won the race, the original operation may still reject
    // later. Attach a handler so it cannot become an unhandled rejection.
    operation.catch(() => undefined);
  });
}
