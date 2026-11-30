import type { FunctionDefinition } from "openai/resources/shared";
import type { z } from "zod";

export type ToolParameters = NonNullable<FunctionDefinition["parameters"]>;

export interface ToolDefinition<TInput> {
  name: string;
  description: string;
  parameters: ToolParameters;
  inputSchema: z.ZodType<TInput>;
  timeoutMs?: number;
  permissions?: readonly string[];
  requiresApproval?: boolean;
  execute: (input: TInput) => unknown | Promise<unknown>;
}

// The registry stores tools with different input types. Each tool's own
// Zod schema protects the boundary before its handler is called.
export type AnyToolDefinition = ToolDefinition<any>;

export class ToolExecutionError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean = false,
  ) {
    super(message);
    this.name = "ToolExecutionError";
  }
}

export class TransientToolExecutionError extends ToolExecutionError {
  constructor(message: string) {
    super(message, true);
    this.name = "TransientToolExecutionError";
  }
}

export class ToolTimeoutError extends ToolExecutionError {
  constructor(timeoutMs: number) {
    super(`The tool timed out after ${timeoutMs} ms.`, false);
    this.name = "ToolTimeoutError";
  }
}
