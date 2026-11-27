import type { AnyToolDefinition } from "../tools/tools.types";
import type { ExecutionError } from "./execution.types";

export interface ValidationSuccess {
  ok: true;
  arguments: unknown;
  durationMs: number;
}

export interface ValidationFailure {
  ok: false;
  arguments: unknown | null;
  error: ExecutionError;
  durationMs: number;
}

export type ValidationResult = ValidationSuccess | ValidationFailure;

export class ToolValidator {
  parseAndValidate(
    tool: AnyToolDefinition,
    rawArguments: string,
  ): ValidationResult {
    const startedAt = performance.now();

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawArguments);
    } catch {
      return {
        ok: false,
        arguments: null,
        error: {
          category: "invalid_arguments_json",
          message: "The model returned tool arguments that are not valid JSON.",
          retryable: false,
        },
        durationMs: Math.round(performance.now() - startedAt),
      };
    }

    const result = tool.inputSchema.safeParse(parsed);
    const durationMs = Math.round(performance.now() - startedAt);

    if (!result.success) {
      const issues = result.error.issues
        .map((issue) => {
          const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
          return `${path}: ${issue.message}`;
        })
        .join("; ");

      return {
        ok: false,
        arguments: parsed,
        error: {
          category: "validation_error",
          message: `Invalid arguments for tool "${tool.name}": ${issues}`,
          retryable: false,
        },
        durationMs,
      };
    }

    return {
      ok: true,
      arguments: result.data,
      durationMs,
    };
  }
}
