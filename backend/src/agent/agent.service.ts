import { randomUUID } from "node:crypto";
import type {
  AgentExecutionResult,
  ApprovalRequest,
} from "../execution/execution.types";
import { ExecutionTrace } from "../observability/execution-trace.service";
import { AgentLoopService } from "./agent-loop.service";
import type {
  AgentLoopOutcome,
  AgentRunState,
  AgentServiceDependencies,
  ApprovalDecision,
} from "./agent.types";
import {
  ApprovalError,
  ApprovalStore,
  type PendingApproval,
} from "./approval.store";

const SYSTEM_PROMPT = `You are the assistant inside Tool Calling Playground, an educational environment for demonstrating tool calling.

Use the provided tools when the request requires one:
- calculate for arithmetic.
- get_weather for current weather or temperature in any city. It calls Open-Meteo for real data; mention Open-Meteo as the source and include the observed time when useful.
- search_database for customer or account lookups. Its records are fictional mock data.
- create_note to create an in-memory demo note. Always provide a stable idempotencyKey; reusing it must not create duplicates.
- request_sensitive_action for simulated sensitive workspace actions. This tool always requires human approval in the backend; never say it succeeded before that approval.

For arithmetic, call calculate instead of computing mentally. Never invent tool results, weather data, or customer records. If a tool returns an error, explain it honestly. Respond in the same language as the user and keep answers concise.`;

export class AgentService {
  private readonly loop: AgentLoopService;
  private readonly approvalStore: ApprovalStore;

  constructor(private readonly deps: AgentServiceDependencies) {
    this.loop = new AgentLoopService(
      deps.llm,
      deps.registry,
      deps.executor,
      deps.limits,
    );
    this.approvalStore = new ApprovalStore({
      ttlMs: deps.approvalTtlMs ?? 300_000,
    });
  }

  async run(userInput: string): Promise<AgentExecutionResult> {
    const startedAtMs = performance.now();
    const trace = new ExecutionTrace(startedAtMs);
    const state: AgentRunState = {
      id: randomUUID(),
      userInput,
      provider: this.deps.provider,
      model: this.deps.model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userInput },
      ],
      iteration: 0,
      toolCalls: [],
      finalResponse: null,
      usage: null,
      status: "running",
      terminationReason: null,
      providerRetries: 0,
      fallbackUsed: false,
      error: null,
      startedAt: new Date().toISOString(),
      startedAtMs,
      completedAt: null,
    };

    trace.record({
      type: "user_message",
      iteration: 0,
      detail: "User message received.",
    });

    let outcome: AgentLoopOutcome;

    try {
      outcome = await this.loop.run(state, trace);
    } catch {
      this.markInternalFailure(state, trace);
      outcome = { kind: "completed" };
    }

    return this.finishOutcome(state, trace, outcome);
  }

  async decideApproval(
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<AgentExecutionResult> {
    const pending = this.approvalStore.take(approvalId);

    if (!pending) {
      throw new ApprovalError(
        404,
        "approval_not_found",
        "Approval request not found or expired.",
      );
    }

    const { state, trace, batch } = pending;
    state.status = "running";
    state.terminationReason = null;
    state.error = null;

    const outcome = await this.loop.resumeAfterApproval(
      state,
      trace,
      batch,
      decision,
    );

    return this.finishOutcome(state, trace, outcome);
  }

  private finishOutcome(
    state: AgentRunState,
    trace: ExecutionTrace,
    outcome: AgentLoopOutcome,
  ): AgentExecutionResult {
    if (outcome.kind === "approval_required") {
      state.status = "awaiting_approval";
      state.terminationReason = "approval_pending";
      state.finalResponse = null;
      state.error = null;

      const pending = this.approvalStore.create(
        state,
        trace,
        outcome.batch,
      );

      return this.buildResult(
        state,
        trace,
        this.toApprovalRequest(pending),
      );
    }

    if (state.status === "running") {
      if (state.finalResponse) {
        state.status = "success";
        state.terminationReason = "final_response";
      } else {
        state.status = "failed";
        state.error = state.error ?? {
          category: "internal_error",
          message: "The execution ended without a result.",
          retryable: false,
        };
        state.terminationReason = state.terminationReason ?? "internal_error";
      }
    }

    return this.buildResult(state, trace);
  }

  private buildResult(
    state: AgentRunState,
    trace: ExecutionTrace,
    approval?: ApprovalRequest,
  ): AgentExecutionResult {
    const completedAt = approval ? null : new Date().toISOString();
    state.completedAt = completedAt;

    return {
      id: state.id,
      status: state.status,
      userInput: state.userInput,
      provider: state.provider,
      model: state.model,
      iterations: state.iteration,
      toolCalls: state.toolCalls,
      finalResponse: state.finalResponse,
      usage: state.usage,
      executionTimeMs: Math.round(
        performance.now() - state.startedAtMs,
      ),
      startedAt: state.startedAt,
      completedAt,
      limits: this.deps.limits,
      terminationReason:
        state.terminationReason ??
        (state.status === "success" ? "final_response" : "internal_error"),
      retries: {
        toolRetries: state.toolCalls.reduce(
          (total, toolCall) => total + toolCall.retryCount,
          0,
        ),
        providerRetries: state.providerRetries,
      },
      fallbackUsed: state.fallbackUsed,
      ...(approval ? { approval } : {}),
      trace: trace.snapshot(),
      ...(state.error ? { error: state.error } : {}),
    };
  }

  private toApprovalRequest(
    pending: PendingApproval,
  ): ApprovalRequest {
    return {
      approvalId: pending.approvalId,
      executionId: pending.executionId,
      toolCalls: pending.batch.approvalToolCalls.map((toolCall) => {
        const tool = this.deps.registry.get(toolCall.name);

        return {
          toolCallId: toolCall.id,
          toolName: toolCall.name,
          rawArguments: toolCall.argumentsJson,
          arguments: tryParseJson(toolCall.argumentsJson),
          permissions: tool?.permissions
            ? [...tool.permissions]
            : [],
        };
      }),
      permissions: pending.batch.permissions,
      createdAt: new Date(pending.createdAtMs).toISOString(),
      expiresAt: new Date(pending.expiresAtMs).toISOString(),
    };
  }

  private markInternalFailure(
    state: AgentRunState,
    trace: ExecutionTrace,
  ): void {
    state.status = "failed";
    state.finalResponse = null;
    state.error = {
      category: "internal_error",
      message: "The execution failed due to an internal error.",
      retryable: false,
    };
    state.terminationReason = "internal_error";
    trace.record({
      type: "error",
      iteration: state.iteration,
      status: "failed",
      detail: state.error.message,
    });
  }
}

function tryParseJson(rawArguments: string): unknown | null {
  try {
    return JSON.parse(rawArguments) as unknown;
  } catch {
    return null;
  }
}
