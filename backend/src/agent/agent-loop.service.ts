import type {
  ChatCompletionAssistantMessageParam,
  ChatCompletionFunctionTool,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions";
import type {
  AgentLimits,
  ExecutionError,
  TokenUsage,
  ToolCallRecord,
  TerminationReason,
} from "../execution/execution.types";
import type { ToolExecutor } from "../execution/tool-executor.service";
import {
  LlmProtocolError,
  LlmProviderError,
  type LlmClient,
  type LlmCompletionResponse,
} from "../llm/llm.types";
import type { ExecutionTrace } from "../observability/execution-trace.service";
import type { ToolRegistry } from "../tools/tools.registry";
import type {
  AgentLoopOutcome,
  AgentRunState,
  ApprovalDecision,
  ApprovalRequiredBatch,
} from "./agent.types";

interface MappedFailure {
  error: ExecutionError;
  terminationReason: TerminationReason;
}

export class AgentLoopService {
  constructor(
    private readonly llm: LlmClient,
    private readonly registry: ToolRegistry,
    private readonly executor: ToolExecutor,
    private readonly limits: AgentLimits,
  ) {}

  async run(
    state: AgentRunState,
    trace: ExecutionTrace,
  ): Promise<AgentLoopOutcome> {
    try {
      return await this.runLoop(state, trace);
    } catch (error) {
      const failure = this.mapError(error);
      this.stopWithError(
        state,
        trace,
        failure.error,
        "failed",
        failure.terminationReason,
      );
      return { kind: "completed" };
    }
  }

  async resumeAfterApproval(
    state: AgentRunState,
    trace: ExecutionTrace,
    batch: ApprovalRequiredBatch,
    decision: ApprovalDecision,
  ): Promise<AgentLoopOutcome> {
    try {
      for (const toolCall of batch.approvalToolCalls) {
        trace.record({
          type: "approval_resolved",
          iteration: batch.iteration,
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          status: decision === "approve" ? "success" : "rejected",
          detail: `Human decision: ${decision}.`,
        });
      }

      await this.executeToolBatch(state, trace, batch.toolCalls, {
        decision,
        approvalToolCallIds: new Set(
          batch.approvalToolCalls.map((toolCall) => toolCall.id),
        ),
      });

      return await this.runLoop(state, trace);
    } catch (error) {
      const failure = this.mapError(error);
      this.stopWithError(
        state,
        trace,
        failure.error,
        "failed",
        failure.terminationReason,
      );
      return { kind: "completed" };
    }
  }

  private async runLoop(
    state: AgentRunState,
    trace: ExecutionTrace,
  ): Promise<AgentLoopOutcome> {
    const tools = this.registry.toModelTools();

    while (true) {
      if (state.iteration >= this.limits.maxIterations) {
        this.stopWithError(
          state,
          trace,
          {
            category: "execution_limit_exceeded",
            message:
              `Maximum Agent Loop iterations reached (${this.limits.maxIterations}). ` +
              "The model did not produce a final answer within the configured limit.",
            retryable: false,
          },
          "failed",
          "max_iterations",
        );
        return { kind: "completed" };
      }

      const response = await this.callModel(state, trace, tools);
      state.messages.push(toAssistantMessage(response));

      if (response.finishReason === "tool_calls" && response.toolCalls.length === 0) {
        this.stopWithError(
          state,
          trace,
          {
            category: "provider_protocol_error",
            message:
              'The model finished with "tool_calls" but returned no tool calls.',
            retryable: false,
          },
          "failed",
          "provider_protocol_error",
        );
        return { kind: "completed" };
      }

      if (response.finishReason !== "tool_calls" && response.toolCalls.length > 0) {
        this.stopWithError(
          state,
          trace,
          {
            category: "provider_protocol_error",
            message:
              `The model requested tools with finish_reason="${response.finishReason}". ` +
              "Tool execution was skipped.",
            retryable: false,
          },
          "failed",
          "provider_protocol_error",
        );
        return { kind: "completed" };
      }

      if (response.toolCalls.length === 0) {
        this.completeWithText(state, trace, response);
        return { kind: "completed" };
      }

      const remainingToolCalls =
        this.limits.maxToolCalls - state.toolCalls.length;

      if (response.toolCalls.length > remainingToolCalls) {
        this.stopWithError(
          state,
          trace,
          {
            category: "execution_limit_exceeded",
            message:
              `Maximum tool calls reached (${this.limits.maxToolCalls}). ` +
              `The model requested ${response.toolCalls.length} call(s), with ` +
              `${Math.max(remainingToolCalls, 0)} remaining under the limit.`,
            retryable: false,
          },
          "failed",
          "max_tool_calls",
        );
        return { kind: "completed" };
      }

      for (const toolCall of response.toolCalls) {
        trace.record({
          type: "tool_selected",
          iteration: state.iteration,
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          detail: "The model requested this tool.",
        });
      }

      const approvalToolCalls = response.toolCalls.filter(
        (toolCall) =>
          this.registry.get(toolCall.name)?.requiresApproval === true,
      );

      if (approvalToolCalls.length > 0) {
        const permissions = [
          ...new Set(
            approvalToolCalls.flatMap(
              (toolCall) =>
                this.registry.get(toolCall.name)?.permissions ?? [],
            ),
          ),
        ];

        for (const toolCall of approvalToolCalls) {
          trace.record({
            type: "approval_required",
            iteration: state.iteration,
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            status: "pending",
            detail: "Human approval is required before execution.",
          });
        }

        return {
          kind: "approval_required",
          batch: {
            iteration: state.iteration,
            toolCalls: response.toolCalls,
            approvalToolCalls,
            permissions,
          },
        };
      }

      await this.executeToolBatch(
        state,
        trace,
        response.toolCalls,
        null,
      );
    }
  }

  private async executeToolBatch(
    state: AgentRunState,
    trace: ExecutionTrace,
    toolCalls: Array<{
      id: string;
      name: string;
      argumentsJson: string;
    }>,
    approval: {
      decision: ApprovalDecision;
      approvalToolCallIds: Set<string>;
    } | null,
  ): Promise<void> {
    const toolRequests = toolCalls.map((toolCall) => ({
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      rawArguments: toolCall.argumentsJson,
      iteration: state.iteration,
      approvalGranted:
        approval?.decision === "approve" &&
        approval.approvalToolCallIds.has(toolCall.id),
      approvalRejected:
        approval?.decision === "reject" &&
        approval.approvalToolCallIds.has(toolCall.id),
    }));

    const records = await this.executor.executeBatch(
      toolRequests,
      trace.record.bind(trace),
    );

    for (const record of records) {
      state.toolCalls.push(record);
      state.messages.push(toToolMessage(record));
    }
  }

  private async callModel(
    state: AgentRunState,
    trace: ExecutionTrace,
    tools: ChatCompletionFunctionTool[],
  ): Promise<LlmCompletionResponse> {
    state.iteration += 1;
    const iteration = state.iteration;

    trace.record({
      type: "llm_request",
      iteration,
      detail: "Sending the conversation to the model.",
    });

    const response = await this.llm.complete({
      messages: [...state.messages],
      tools,
    });

    state.model = response.model;
    state.usage = state.usage
      ? addUsage(state.usage, response.usage)
      : response.usage;
    state.providerRetries += Math.max(response.attempts - 1, 0);
    state.fallbackUsed = state.fallbackUsed || response.fallbackUsed;

    trace.record({
      type: "llm_response",
      iteration,
      status: "success",
      durationMs: response.durationMs,
      detail:
        `finish_reason=${response.finishReason}; ` +
        `attempts=${response.attempts}; fallback_used=${response.fallbackUsed}`,
    });

    return response;
  }

  private completeWithText(
    state: AgentRunState,
    trace: ExecutionTrace,
    response: LlmCompletionResponse,
  ): void {
    if (response.finishReason !== "stop") {
      const failure = finishReasonFailure(response.finishReason);
      this.stopWithError(
        state,
        trace,
        failure.error,
        "failed",
        failure.terminationReason,
      );
      return;
    }

    const text = response.content?.trim();

    if (!text) {
      this.stopWithError(
        state,
        trace,
        {
          category: "provider_protocol_error",
          message: "The model stopped without producing a final response.",
          retryable: false,
        },
        "failed",
        "provider_protocol_error",
      );
      return;
    }

    state.finalResponse = text;
    state.status = "success";
    state.error = null;
    state.terminationReason = "final_response";

    trace.record({
      type: "final_response",
      iteration: state.iteration,
      status: "success",
      detail: "Final model response received.",
    });
  }

  private stopWithError(
    state: AgentRunState,
    trace: ExecutionTrace,
    error: ExecutionError,
    status: "failed" | "incomplete",
    terminationReason: TerminationReason,
  ): void {
    state.status = status;
    state.error = error;
    state.finalResponse = null;
    state.terminationReason = terminationReason;

    trace.record({
      type: "error",
      iteration: state.iteration,
      status,
      detail: error.message,
    });
  }

  private mapError(error: unknown): MappedFailure {
    if (error instanceof LlmProviderError) {
      return {
        error: {
          category: "provider_error",
          message: error.message,
          retryable: error.retryable,
        },
        terminationReason: "provider_error",
      };
    }

    if (error instanceof LlmProtocolError) {
      return {
        error: {
          category: "provider_protocol_error",
          message: error.message,
          retryable: false,
        },
        terminationReason: "provider_protocol_error",
      };
    }

    return {
      error: {
        category: "internal_error",
        message: "The execution failed due to an internal error.",
        retryable: false,
      },
      terminationReason: "internal_error",
    };
  }
}

function toAssistantMessage(
  response: LlmCompletionResponse,
): ChatCompletionAssistantMessageParam {
  return {
    role: "assistant",
    content: response.content,
    ...(response.toolCalls.length > 0
      ? {
          tool_calls: response.toolCalls.map((call) => ({
            id: call.id,
            type: "function" as const,
            function: {
              name: call.name,
              arguments: call.argumentsJson,
            },
          })),
        }
      : {}),
  };
}

function toToolMessage(record: ToolCallRecord): ChatCompletionToolMessageParam {
  const payload =
    record.status === "success"
      ? { ok: true, result: record.result ?? null }
      : {
          ok: false,
          error: record.error ?? {
            category: "tool_execution_error",
            message: "The tool did not complete.",
            retryable: false,
          },
        };

  return {
    role: "tool",
    tool_call_id: record.toolCallId,
    content: JSON.stringify(payload),
  };
}

function addUsage(total: TokenUsage, next: TokenUsage): TokenUsage {
  return {
    inputTokens: total.inputTokens + next.inputTokens,
    outputTokens: total.outputTokens + next.outputTokens,
    totalTokens: total.totalTokens + next.totalTokens,
  };
}

function finishReasonFailure(reason: string): MappedFailure {
  switch (reason) {
    case "length":
      return {
        error: {
          category: "provider_protocol_error",
          message:
            "The model response was truncated because the output token limit was reached.",
          retryable: false,
        },
        terminationReason: "provider_protocol_error",
      };
    case "content_filter":
      return {
        error: {
          category: "provider_protocol_error",
          message:
            "The model response was blocked by the provider content filter.",
          retryable: false,
        },
        terminationReason: "provider_protocol_error",
      };
    case "insufficient_system_resource":
      return {
        error: {
          category: "provider_error",
          message:
            "The provider could not complete the request due to insufficient system resources.",
          retryable: true,
        },
        terminationReason: "provider_error",
      };
    case "aborted":
      return {
        error: {
          category: "provider_error",
          message: "The provider aborted the request.",
          retryable: true,
        },
        terminationReason: "provider_error",
      };
    default:
      return {
        error: {
          category: "provider_protocol_error",
          message: `The model stopped with an unsupported finish reason: ${reason}.`,
          retryable: false,
        },
        terminationReason: "provider_protocol_error",
      };
  }
}
