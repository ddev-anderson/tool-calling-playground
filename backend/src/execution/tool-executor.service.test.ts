import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createDefaultToolRegistry, ToolRegistry } from "../tools/tools.registry";
import {
  TransientToolExecutionError,
  type ToolDefinition,
} from "../tools/tools.types";
import type { TraceEventInput, TraceRecorder } from "./execution.types";
import { ToolExecutor } from "./tool-executor.service";
import { ToolValidator } from "./tool-validator.service";

function createRecorder(): {
  events: TraceEventInput[];
  record: TraceRecorder;
} {
  const events: TraceEventInput[] = [];
  return {
    events,
    record: (event) => {
      events.push(event);
    },
  };
}

describe("ToolExecutor", () => {
  const validator = new ToolValidator();

  it("executes a valid calculator call and records the trace", async () => {
    const registry = createDefaultToolRegistry();
    const executor = new ToolExecutor(registry, validator);
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_1",
        toolName: "calculate",
        rawArguments: JSON.stringify({
          operation: "multiply",
          a: 150,
          b: 20,
        }),
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("success");
    expect(result.result).toEqual({ value: 3000 });
    expect(result.arguments).toEqual({
      operation: "multiply",
      a: 150,
      b: 20,
    });
    expect(result.executionTimeMs).toBeGreaterThanOrEqual(0);
    expect(events.map((event) => event.type)).toEqual([
      "tool_validated",
      "tool_execution",
      "tool_result",
    ]);
    expect(events.at(-1)?.status).toBe("success");
  });

  it("rejects malformed JSON without executing the tool", async () => {
    const execute = vi.fn();
    const registry = new ToolRegistry();
    const tool: ToolDefinition<{ value: number }> = {
      name: "spy_tool",
      description: "Test tool",
      parameters: {
        type: "object",
        properties: { value: { type: "number" } },
        required: ["value"],
        additionalProperties: false,
      },
      inputSchema: z.object({ value: z.number() }).strict(),
      execute,
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator);
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_bad",
        toolName: "spy_tool",
        rawArguments: '{"value":',
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("rejected");
    expect(result.error?.category).toBe("invalid_arguments_json");
    expect(execute).not.toHaveBeenCalled();
    expect(events.map((event) => event.type)).toEqual([
      "tool_validated",
      "tool_result",
    ]);
  });

  it("rejects schema-invalid arguments without executing the tool", async () => {
    const registry = createDefaultToolRegistry();
    const executor = new ToolExecutor(registry, validator);
    const { record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_2",
        toolName: "calculate",
        rawArguments: JSON.stringify({
          operation: "power",
          a: 2,
          b: 3,
        }),
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("rejected");
    expect(result.error?.category).toBe("validation_error");
    expect(result.executionTimeMs).toBe(0);
  });

  it("rejects unknown tools safely", async () => {
    const registry = createDefaultToolRegistry();
    const executor = new ToolExecutor(registry, validator);
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_unknown",
        toolName: "delete_everything",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("rejected");
    expect(result.error?.category).toBe("unknown_tool");
    expect(result.arguments).toBeNull();
    expect(events.map((event) => event.type)).toEqual(["tool_result"]);
  });

  it("records an execution failure for division by zero", async () => {
    const registry = createDefaultToolRegistry();
    const executor = new ToolExecutor(registry, validator);
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_div_zero",
        toolName: "calculate",
        rawArguments: JSON.stringify({
          operation: "divide",
          a: 10,
          b: 0,
        }),
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("failed");
    expect(result.error?.category).toBe("tool_execution_error");
    expect(result.error?.message).toBe("Division by zero is not allowed.");
    expect(events.at(-1)?.status).toBe("failed");
  });

  it("retries a transient tool failure with backoff metadata", async () => {
    let attempts = 0;
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "flaky",
      description: "Flaky test tool",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      timeoutMs: 1000,
      execute: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new TransientToolExecutionError(
            "temporary upstream failure",
          );
        }
        return { ok: true };
      },
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator, {
      retryPolicy: {
        maxAttempts: 2,
        baseDelayMs: 0,
        maxDelayMs: 0,
        jitterRatio: 0,
      },
      defaultTimeoutMs: 1000,
    });
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_flaky",
        toolName: "flaky",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("success");
    expect(result.retryCount).toBe(1);
    expect(attempts).toBe(2);
    expect(events.map((event) => event.type)).toContain("tool_retry");
  });

  it("stops retrying after the configured maximum attempts", async () => {
    let attempts = 0;
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "always_flaky",
      description: "Always failing test tool",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      timeoutMs: 1000,
      execute: async () => {
        attempts += 1;
        throw new TransientToolExecutionError("upstream unavailable");
      },
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator, {
      retryPolicy: {
        maxAttempts: 2,
        baseDelayMs: 0,
        maxDelayMs: 0,
        jitterRatio: 0,
      },
      defaultTimeoutMs: 1000,
    });
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_exhausted",
        toolName: "always_flaky",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("failed");
    expect(result.retryCount).toBe(1);
    expect(result.error?.retryable).toBe(true);
    expect(attempts).toBe(2);
    expect(
      events.filter((event) => event.type === "tool_retry"),
    ).toHaveLength(1);
  });

  it("marks a tool that exceeds its timeout as timed_out", async () => {
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "slow_tool",
      description: "Never completes",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      timeoutMs: 10,
      execute: () => new Promise<never>(() => undefined),
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator, {
      retryPolicy: {
        maxAttempts: 1,
        baseDelayMs: 0,
        maxDelayMs: 0,
        jitterRatio: 0,
      },
      defaultTimeoutMs: 1000,
    });
    const { events, record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_slow",
        toolName: "slow_tool",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("timed_out");
    expect(result.error?.category).toBe("timeout");
    expect(result.retryCount).toBe(0);
    expect(events.at(-1)?.status).toBe("timed_out");
  });

  it("rejects a tool when the agent lacks its permission", async () => {
    const execute = vi.fn();
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "protected_tool",
      description: "Permission-protected test tool",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      permissions: ["secret:read"],
      execute,
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator, {
      grantedPermissions: new Set(["other:permission"]),
    });
    const { record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_protected",
        toolName: "protected_tool",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("rejected");
    expect(result.error?.category).toBe("permission_error");
    expect(execute).not.toHaveBeenCalled();
  });

  it("does not execute an approval-required tool without approval", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "approval_tool",
      description: "Approval-protected test tool",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      permissions: ["action:request"],
      requiresApproval: true,
      execute,
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator, {
      grantedPermissions: new Set(["action:request"]),
    });
    const { record } = createRecorder();

    const unapproved = await executor.execute(
      {
        toolCallId: "call_unapproved",
        toolName: "approval_tool",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );
    const rejected = await executor.execute(
      {
        toolCallId: "call_rejected",
        toolName: "approval_tool",
        rawArguments: "{}",
        iteration: 1,
        approvalRejected: true,
      },
      record,
    );
    const approved = await executor.execute(
      {
        toolCallId: "call_approved",
        toolName: "approval_tool",
        rawArguments: "{}",
        iteration: 1,
        approvalGranted: true,
      },
      record,
    );

    expect(unapproved.status).toBe("rejected");
    expect(unapproved.error?.category).toBe("permission_error");
    expect(rejected.status).toBe("rejected");
    expect(rejected.error?.message).toBe(
      "The human approver rejected this action.",
    );
    expect(approved.status).toBe("success");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("executes independent tool calls concurrently", async () => {
    const timings = new Map<string, { start: number; end: number }>();
    const registry = new ToolRegistry();

    for (const name of ["parallel_a", "parallel_b"]) {
      const tool: ToolDefinition<Record<string, never>> = {
        name,
        description: "Parallel test tool",
        parameters: {
          type: "object",
          properties: {},
          required: [],
          additionalProperties: false,
        },
        inputSchema: z.object({}).strict(),
        timeoutMs: 1000,
        execute: async () => {
          const start = performance.now();
          await new Promise((resolve) => setTimeout(resolve, 40));
          const end = performance.now();
          timings.set(name, { start, end });
          return { name };
        },
      };
      registry.register(tool);
    }

    const executor = new ToolExecutor(registry, validator, {
      retryPolicy: {
        maxAttempts: 1,
        baseDelayMs: 0,
        maxDelayMs: 0,
        jitterRatio: 0,
      },
      defaultTimeoutMs: 1000,
    });
    const { record } = createRecorder();

    const results = await executor.executeBatch(
      [
        {
          toolCallId: "call_a",
          toolName: "parallel_a",
          rawArguments: "{}",
          iteration: 1,
        },
        {
          toolCallId: "call_b",
          toolName: "parallel_b",
          rawArguments: "{}",
          iteration: 1,
        },
      ],
      record,
    );

    expect(results.map((result) => result.status)).toEqual([
      "success",
      "success",
    ]);
    const a = timings.get("parallel_a");
    const b = timings.get("parallel_b");
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(a!.start < b!.end && b!.start < a!.end).toBe(true);
  });

  it("does not expose unexpected internal errors to the model", async () => {
    const registry = new ToolRegistry();
    const tool: ToolDefinition<Record<string, never>> = {
      name: "explode",
      description: "Test tool",
      parameters: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      inputSchema: z.object({}).strict(),
      execute: () => {
        throw new Error("internal secret detail");
      },
    };
    registry.register(tool);
    const executor = new ToolExecutor(registry, validator);
    const { record } = createRecorder();

    const result = await executor.execute(
      {
        toolCallId: "call_explode",
        toolName: "explode",
        rawArguments: "{}",
        iteration: 1,
      },
      record,
    );

    expect(result.status).toBe("failed");
    expect(result.error?.message).toBe(
      "The tool failed during execution.",
    );
    expect(result.error?.message).not.toContain("secret");
  });
});
