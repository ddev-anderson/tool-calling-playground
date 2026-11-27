import { randomUUID } from "node:crypto";
import type { AgentExecutionResult } from "../execution/execution.types";
import { ExecutionTrace } from "../observability/execution-trace.service";
import { AgentLoopService } from "./agent-loop.service";
import type { AgentRunState, AgentServiceDependencies } from "./agent.types";

const SYSTEM_PROMPT = `You are the assistant inside Tool Calling Playground, an educational environment for demonstrating tool calling.

Use the provided tools when the request requires one:
- calculate for arithmetic.
- get_weather for current weather or temperature in any city. It calls Open-Meteo for real data; mention Open-Meteo as the source and include the observed time when useful.
- search_database for customer or account lookups. Its records are fictional mock data.
- create_note to create an in-memory demo note. Always provide a stable idempotencyKey; reusing it must not create duplicates.

For arithmetic, call calculate instead of computing mentally. Never invent tool results, weather data, or customer records. If a tool returns an error, explain it honestly. Respond in the same language as the user and keep answers concise.`;

export class AgentService {
  private readonly loop: AgentLoopService;

  constructor(private readonly deps: AgentServiceDependencies) {
    this.loop = new AgentLoopService(
      deps.llm,
      deps.registry,
      deps.executor,
      deps.limits,
    );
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
      completedAt: null,
    };

    trace.record({
      type: "user_message",
      iteration: 0,
      detail: "User message received.",
    });

    try {
      await this.loop.run(state, trace);
    } catch {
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

    const completedAt = new Date().toISOString();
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
      executionTimeMs: Math.round(performance.now() - startedAtMs),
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
      trace: trace.snapshot(),
      ...(state.error ? { error: state.error } : {}),
    };
  }
}
