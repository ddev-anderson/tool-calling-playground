# Stage 3 — Agent Loop and Multi-step Execution

**Status:** Implemented, covered by 62 automated backend tests, and verified live against DeepSeek with a real multi-step run using live Open-Meteo weather data. Chat summary is in Portuguese; this document is in English.

> **Post-Stage 3 update:** the weather tool previously used deterministic mock data. It now calls Open-Meteo for real current weather for any city, with no city allowlist. The live verification below was re-run with the real integration.

## Objective

Turn the single tool round from Stages 1–2 into a bounded Agent Loop:

```text
User input
   │
   ▼
Model request
   │
   ├── final answer? ── yes ──► finish
   │
   no (tool calls)
   │
   ▼
Validate + execute tools
   │
   ▼
Append tool results
   │
   ▼
Model request again
   │
   └── repeat until final answer or a limit
```

The model may now use the result of one tool to decide the next action, without the backend hardcoding the sequence.

## What changed

- Added `backend/src/agent/agent-loop.service.ts`.
- Replaced the single tool round with repeated model/tool iterations.
- Added explicit execution limits:
  - `MAX_AGENT_ITERATIONS` (default 6)
  - `MAX_TOOL_CALLS` (default 12)
- Added `terminationReason` to the execution contract:
  - `final_response`
  - `max_iterations`
  - `max_tool_calls`
  - `provider_error`
  - `provider_protocol_error`
  - `internal_error`
- Added the configured limits to the response.
- Updated the dashboard to show:
  - iteration count and limit;
  - total tool calls and limit;
  - termination reason;
  - every model/tool iteration in the timeline.
- Removed the Stage 1/2 `incomplete` boundary for a second tool round: it is now a normal loop.
- Added tests for sequential tool rounds, iteration limits, tool-call limits, and provider failure in a later iteration.

## Architecture and files

```text
backend/src/agent/
├── agent.service.ts       Run lifecycle, state creation, result contract
├── agent-loop.service.ts  Bounded model/tool loop, errors, limits
└── agent.types.ts         Run state, limits, request schema

backend/src/execution/
└── execution.types.ts     Error categories, termination reasons, contract
```

The `AgentService` owns the execution lifecycle:

1. Creates the execution ID.
2. Builds the initial system/user messages.
3. Creates the trace.
4. Delegates to `AgentLoopService`.
5. Converts the final state into `AgentExecutionResult`.

The `AgentLoopService` owns the loop:

1. Sends the current conversation and tool definitions.
2. Records the model response.
3. Appends the assistant message.
4. Stops on a valid final answer.
5. Executes tool calls and appends correlated tool results.
6. Repeats.
7. Enforces iteration and tool-call limits.
8. Records a clear termination reason.

## Agent State

The loop mutates an explicit `AgentRunState`:

| Field | Purpose |
|---|---|
| `id` | Execution identifier |
| `userInput` | Original validated request |
| `provider`, `model` | Provider metadata |
| `messages` | Full conversation, including system, user, assistant, and tool messages |
| `iteration` | Number of model calls made |
| `toolCalls` | Executed tool calls across all iterations |
| `finalResponse` | Final model answer or `null` |
| `usage` | Aggregated provider-reported tokens |
| `status` | `running`, `success`, or `failed` |
| `terminationReason` | Why the loop stopped |
| `error` | Structured failure, when applicable |
| `startedAt`, `completedAt` | Execution timestamps |

The message history is the short-term memory of the run. The provider API is stateless, so the backend resends the complete history on every iteration. Input tokens are therefore billed again for the accumulated conversation; the aggregate reflects real usage.

## Execution limits

| Environment variable | Default | Meaning |
|---|---|---|
| `MAX_AGENT_ITERATIONS` | 6 | Maximum model calls per execution |
| `MAX_TOOL_CALLS` | 12 | Maximum executed tool calls per execution |

### Behavior when a limit is reached

- **Iteration limit:** the loop stops before making another model call. Status is `failed`, error category is `execution_limit_exceeded`, termination reason is `max_iterations`.
- **Tool-call limit:** before executing the next batch of tool calls, the loop checks how many calls remain. If the model requested more than the remaining budget, none of that batch is executed. Status is `failed`, error category is `execution_limit_exceeded`, termination reason is `max_tool_calls`.

The execution ends with a clear error instead of looping indefinitely or returning a fabricated answer. Earlier tool calls and provider usage remain in the result for diagnosis.

## Loop protocol rules

- A response with `finish_reason: "tool_calls"` must contain at least one tool call.
- A response with tool calls but a different finish reason is rejected before execution. This prevents executing truncated arguments after `finish_reason: "length"`.
- A response with no tool calls and `finish_reason: "stop"` is the final answer.
- A final response with empty text is a protocol failure.
- One `tool` message is appended per call, in order, with the matching `tool_call_id`.
- The full assistant message is appended before tool results.
- Tools are looked up in the registry. Unknown names are rejected by the executor, and the model receives a structured error tool result.
- Tool argument JSON is parsed and validated with Zod before the handler runs.
- The loop continues after tool failures; the model can see the error result and decide what to do next.
- Provider errors terminate the loop immediately, preserving completed tool calls and usage.

## Live verification

A real DeepSeek execution was run through the backend with the live weather integration:

> “Get the current weather in Lisbon. Then multiply the temperature by 2 with the calculator, and tell me both values.”

Result:

| Item | Value |
|---|---|
| Status | `success` |
| Iterations | 3 |
| Tool calls | 2 |
| Tool 1 | `get_weather` → Lisbon, 16.5 °C, Partly cloudy, Open-Meteo |
| Tool 2 | `calculate` → `{ "value": 33 }` |
| Weather observation | `2026-11-27T17:00`, Europe/Lisbon |
| Weather tool execution | 1.60 s |
| Final answer | Reported both values and cited Open-Meteo |
| Termination | `final_response` |
| Limits | 6 iterations / 12 tool calls |
| Tokens | 2,798 input + 179 output = 2,977 total |
| Backend execution time | 5.05 s |

Lisbon was not in the previous mock dataset, so this run also confirms that geocoding now supports arbitrary cities.

Trace shape:

```text
user_message
llm_request (iteration 1)
llm_response (iteration 1)
tool_selected get_weather
tool_validated
tool_execution
tool_result
llm_request (iteration 2)
llm_response (iteration 2)
tool_selected calculate
tool_validated
tool_execution
tool_result
llm_request (iteration 3)
llm_response (iteration 3)
final_response
```

The model decided the order. The backend did not contain a rule saying “after weather, calculate.” It validated and executed each requested tool and fed the observations back into the loop. The weather observation was fetched from Open-Meteo, validated against Zod schemas, and then used by the model as input to the calculator.

## API contract additions

The execution response now includes:

```json
{
  "iterations": 3,
  "limits": {
    "maxIterations": 6,
    "maxToolCalls": 12
  },
  "terminationReason": "final_response"
}
```

`iterations` is the number of model calls, not the number of tool calls. Each tool-call record keeps its own `iteration`, so the dashboard can show which call belonged to which Agent Loop step.

The trace repeats the LLM/tool event group once per iteration. This makes the full lifecycle visible without inventing intermediate events.

## AI agent concepts learned

### AI Agent

An agent is not just an LLM with tools. It is a system that repeatedly:

1. observes the current state;
2. decides on an action;
3. acts through a controlled interface;
4. observes the result;
5. continues or stops.

### Agent Loop

The loop is the control flow owned by the application. The model supplies decisions; the backend supplies execution, validation, and stopping conditions. This is analogous to an orchestration loop in a distributed backend system.

### ReAct

The run follows the observe/act pattern: the model requests a tool (action), receives its result (observation), and decides the next step. DeepSeek thinking mode is disabled in this project, so we do not rely on exposed chain-of-thought; the ReAct structure is visible in the tool loop itself.

### Planning and task decomposition

The model decomposes a request into steps. In the live example, it first needed the weather, then used that result to perform a calculation. The backend did not encode that plan. Execution limits and validation keep the emergent plan bounded and safe.

### Sequential and conditional execution

- Sequential: the second tool depended on the first tool's output.
- Conditional: the model can choose different actions after seeing a tool error, an empty result, or a successful result.
- The backend enforces limits regardless of the model's plan.

### Agent State and short-term memory

The message history is the agent's short-term memory for this run. It contains:
- the original system prompt;
- the user request;
- assistant messages with tool calls;
- tool results.

Cross-run memory is not implemented; each HTTP request starts with fresh state.

### Observability

A loop is harder to debug than a single call. The trace records iteration numbers, tool identifiers, validation/execution durations, token usage, and the termination reason. The UI renders those facts; it does not simulate progress.

## Tests

Current total: **62 tests in 8 files**.

New Stage 3 coverage:

- multi-step sequential tool rounds (`get_weather` followed by `calculate`);
- conversation history preserved across three model calls;
- iteration limit termination;
- tool-call limit termination before overflow execution;
- provider failure in a later iteration preserves earlier tool calls and usage;
- termination reason on success and failures;
- limits included in the result.

Existing coverage remains:

- calculator, weather, and database tools;
- Open-Meteo geocoding/forecast parsing, arbitrary city names, HTTP failures, timeouts, and external response validation;
- JSON parsing and Zod validation;
- unknown tools;
- malformed provider responses;
- truncated tool calls;
- empty final responses;
- direct answers without tools;
- multiple tools in a single model response.

Weather unit and agent tests use an injected fake fetcher, so automated tests never call Open-Meteo or DeepSeek.

The Stage 1/2 test that expected `incomplete` after a second tool round was replaced by the multi-step loop test.

## How to run and test

```bash
cd backend
npm test
npm run typecheck

cd ../frontend
npm run build
npm run lint
```

Start the backend and frontend as described in the README, then try:

- “Get the current weather in Lisbon. Then multiply the temperature by 2 with the calculator.”
- “Find customer 123. Then calculate 150 multiplied by 20.”
- “What is the weather in Tokyo?” (one tool round, live Open-Meteo data)
- “Explain what tool calling is.” (no tool)
- Use a very low `MAX_AGENT_ITERATIONS` or `MAX_TOOL_CALLS` in `backend/.env` to observe safe limit termination.

## Known limitations

- The loop runs only within a single HTTP request; no durable execution or resumable state.
- Tool calls are executed sequentially, even when independent; Stage 4 introduces parallel execution.
- Weather has an 8-second external request timeout, but there is no general retry, rate-limit, fallback, or idempotency policy yet.
- No human approval or permissions yet; Stage 5.
- No cross-run memory.
- No streaming/SSE; the full trace arrives when the execution completes.
- DeepSeek thinking mode remains disabled.
- Limits are process configuration, not per-user policy.

## Completion criteria

- [x] One request can trigger multiple sequential tool rounds.
- [x] Each tool result is associated with its request by `tool_call_id`.
- [x] Conversation state is preserved across iterations.
- [x] The loop stops on a valid final answer.
- [x] Maximum iterations are enforced.
- [x] Maximum tool calls are enforced.
- [x] Termination reasons are explicit.
- [x] Provider failure in a later iteration preserves completed work.
- [x] The frontend shows every iteration, tool call, result, and the final answer.
- [x] 62 backend tests passing.
- [x] Backend type check passing.
- [x] Frontend production build and lint passing.
- [x] Live multi-step DeepSeek verification passed.
- [x] English Stage 3 documentation.

## Next stage

Stage 4 introduces reliability and advanced execution:

- parallel tool calling for independent calls;
- retries with backoff and jitter;
- per-tool timeouts;
- structured error categories and safe failure handling;
- idempotency;
- in-memory rate limiting;
- explicit provider/tool fallback.

The Agent Loop will remain the execution core; Stage 4 hardens it.
