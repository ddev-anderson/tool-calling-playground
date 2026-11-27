# Stage 1 — First Tool Calling Implementation

**Status:** Implemented and verified with automated tests, backend type checking, frontend build/lint, and HTTP contract checks. A live DeepSeek call requires `DEEPSEEK_API_KEY` and remains a manual verification step.

## Objective

Build the complete tool-calling lifecycle with one calculator tool:

```text
User → DeepSeek → tool_calls → JSON parse + Zod validation
     → backend execution → tool result → DeepSeek → final response
```

The goal is to make every transition observable and to demonstrate that the model decides **whether** to request a tool, while the backend decides **whether it may run**.

## Provider

DeepSeek is used through its OpenAI-compatible Chat Completions API:

- SDK: official `openai` package
- Base URL: `https://api.deepseek.com`
- Model: `DEEPSEEK_MODEL`, default `deepseek-flash`
- Tool choice: `"auto"`
- Thinking: disabled in Stage 1 with `thinking: { type: "disabled" }`
- Execution loop: written manually; no SDK tool runner

The `thinking` field is a DeepSeek extension not present in the OpenAI TypeScript types. It is isolated in `backend/src/llm/llm.service.ts` through a local request type extension.

Thinking mode is disabled for this stage because DeepSeek's thinking mode requires replaying `reasoning_content` across tool-calling turns. Disabling it keeps the Stage 1 protocol limited to the standard function-calling flow.

## What was implemented

### Backend

- Native Node HTTP server with:
  - `GET /health`
  - `POST /api/agent/run`
  - JSON body parsing with a size limit
  - Zod request validation
  - structured 400/413/415/500 error envelopes
- Zod-validated environment configuration with fail-fast startup.
- DeepSeek LLM adapter:
  - OpenAI SDK client
  - function tool definitions
  - model selection through the environment
  - provider error mapping
  - duration and token usage capture
- Calculator tool:
  - add, subtract, multiply, divide
  - finite-number checks
  - division-by-zero failure
  - no `eval`
- Tool registry:
  - register, resolve, list, and convert tools to the OpenAI function-tool shape
- Tool validator:
  - strict `JSON.parse`
  - Zod schema validation
  - safe validation messages
- Tool executor:
  - registry lookup
  - validation and execution timing
  - structured statuses (`success`, `failed`, `rejected`)
  - unknown-tool handling
  - safe error behavior
- Agent service:
  - explicit run state
  - system prompt plus user message
  - one assistant tool-calling turn
  - one follow-up model call
  - all tool results returned as separate `role: "tool"` messages
  - terminal handling for provider failures, truncation, empty responses, and a second tool round
- Observability:
  - backend-owned trace events with ISO timestamps and offsets
  - per-event durations
  - aggregate token usage across model calls
  - total backend execution duration

### Frontend

- React + Vite dashboard in a dark developer-tool style.
- Chat panel with:
  - instruction input
  - Enter-to-send
  - example prompts
  - run history
  - truthful coarse running state (no simulated steps)
- Execution inspector with:
  - user input
  - provider and model
  - execution status
  - selected tools
  - tool arguments and results
  - validation and execution durations
  - final response
  - input, output, and total tokens
  - backend-measured total execution time
  - timeline rendered from real trace events
- Responsive layout and non-color-only status labels.

### Documentation and tests

- 38 backend tests with Vitest.
- A scripted `LlmClient` for agent tests and a local HTTP server for the DeepSeek adapter test; no paid API calls in automated tests.
- Type checking for backend and frontend.
- Production frontend build.
- This document.

## Architecture and files

```text
backend/src/
├── server.ts                         Native HTTP composition root
├── config/env.ts                     Zod environment validation
├── agent/
│   ├── agent.service.ts              Single-round orchestration
│   └── agent.types.ts                Request schema and run state
├── llm/
│   ├── llm.service.ts                DeepSeek / OpenAI-compatible adapter
│   └── llm.types.ts                  Provider-neutral LLM contracts
├── tools/
│   ├── tools.types.ts                Tool contract and safe error class
│   ├── calculator.tool.ts            Calculator definition and handler
│   └── tools.registry.ts             Tool lookup and model schema conversion
├── execution/
│   ├── execution.types.ts            Shared execution and trace types
│   ├── tool-validator.service.ts     JSON.parse + Zod validation
│   └── tool-executor.service.ts      Lookup, validation, execution, timing
├── observability/
│   └── execution-trace.service.ts    Real event recording
└── testing/
    └── fake-llm-client.ts            Scripted provider for tests

frontend/src/
├── App.tsx
├── components/                       Chat, execution, timeline, tool cards
├── services/api.ts                   Native fetch client
├── types/                            Backend contract and UI state types
├── utils/                            Formatting and status helpers
└── styles/index.css                  Dark dashboard theme
```

## Execution flow

1. The server validates `{ message }` with Zod.
2. `AgentService` creates an execution ID and an explicit run state.
3. The conversation starts with a system message and the user message.
4. The backend sends the messages and the calculator function definition to DeepSeek.
5. If the model returns a normal answer, the run succeeds with zero tool calls.
6. If the model returns `tool_calls` with `finish_reason: "tool_calls"`, the run continues.
7. The assistant message is appended to the conversation with its tool calls.
8. For each tool call:
   - the registry resolves the tool;
   - `function.arguments` is parsed as JSON;
   - the parsed value is validated with Zod;
   - only valid arguments reach the tool handler;
   - a `ToolCallRecord` and real trace events are produced.
9. One `role: "tool"` message per call is appended, keyed by `tool_call_id`.
10. The backend sends the updated conversation to the model again.
11. The final text is returned with usage, timings, tool records, and the trace.

### Stage 1 boundary

The backend handles all tool calls inside the first assistant response. It does **not** execute a second assistant turn that requests more tools. If that happens, the run ends with:

- `status: "incomplete"`
- `error.category: "incomplete_execution"`
- no fabricated final answer

The repeated loop is introduced in Stage 3.

## API contract

### Request

```http
POST /api/agent/run
Content-Type: application/json

{ "message": "Calculate 150 multiplied by 20." }
```

### Response fields

| Field | Meaning |
|---|---|
| `id` | Execution identifier |
| `status` | `success`, `failed`, or `incomplete` for this stage |
| `userInput` | Original validated message |
| `provider` / `model` | Provider and actual model reported by the API |
| `iterations` | Number of model requests made |
| `toolCalls` | One record per model-requested tool call |
| `finalResponse` | Real final model text, or `null` |
| `usage` | Aggregate provider-reported tokens, or `null` |
| `executionTimeMs` | Backend wall-clock duration |
| `startedAt` / `completedAt` | ISO timestamps |
| `trace` | Real ordered execution events |
| `error` | Structured error when the run failed or was incomplete |

### Tool call record

Each record includes:

- `toolCallId`
- `toolName`
- `rawArguments` (the exact JSON string from the model)
- `arguments` (parsed value, or `null` when JSON parsing failed)
- `status`: `success`, `failed`, or `rejected`
- `result` or `error`
- `iteration`
- `validationTimeMs`
- `executionTimeMs`
- `startedAt` and `finishedAt`

### Trace event types

`user_message`, `llm_request`, `llm_response`, `tool_selected`, `tool_validated`, `tool_execution`, `tool_result`, `final_response`, `error`.

Each event carries a real ISO timestamp, a millisecond offset from execution start, an iteration number, and optional status, duration, tool name, tool call ID, and safe detail text.

### HTTP errors

Request-level failures are returned as structured envelopes:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid request body.",
    "details": [{ "path": "message", "message": "Message must not be empty." }]
  }
}
```

Execution-level failures return HTTP 200 with a normal execution result and a non-success status, so the client can display the trace and error together.

## Failure semantics

| Situation | Tool status | Run status | Behavior |
|---|---|---|---|
| Invalid JSON arguments | `rejected` | Usually success if the model still answers | Tool does not run; the model receives a structured error tool result |
| Zod schema violation | `rejected` | Usually success if the model still answers | Extra or wrong fields are rejected |
| Unknown tool name | `rejected` | Usually success if the model still answers | No handler is invoked |
| Division by zero | `failed` | Usually success if the model still answers | Safe execution error returned to the model |
| Provider error | — | `failed` | Usage from completed calls is preserved; no fake answer |
| Truncated tool call (`finish_reason: "length"`) | — | `failed` | Tools are not executed |
| Second tool round requested | — | `incomplete` | Stage 1 stops explicitly |
| Model returns no text | — | `failed` | Protocol failure is reported |

The model is not trusted just because it produced a well-formed request. The backend's validator and executor are the enforcement point.

## AI agent concepts learned

- **Tool definition**: the name, description, and JSON Schema advertised to the model.
- **Tool selection**: a probabilistic model decision; it has no side effects.
- **Tool request**: a structured `tool_calls[]` entry, not direct execution.
- **Argument boundary**: DeepSeek returns `function.arguments` as a JSON string; parsing is part of the trust boundary.
- **Runtime validation**: TypeScript types disappear at runtime; Zod validates untrusted data.
- **Tool result correlation**: each result is returned with the model-provided `tool_call_id`.
- **Execution isolation**: the calculator is a normal backend function; there is no arbitrary code execution.
- **Agent state**: the message history is the short-term state needed to continue a run.
- **Stateless provider API**: the full conversation history is resent on each model call.
- **Token accounting**: input tokens are billed again for resent history; totals are aggregated across calls.
- **Observability**: the backend records real events and timings; the frontend only renders them.
- **Authority boundary**: the model proposes, the backend validates and executes.

### Useful backend analogies

- Tool definition ≈ API contract published to a client.
- Tool registry ≈ service registry.
- Tool call ≈ RPC request.
- Tool result ≈ RPC response keyed by `tool_call_id`.
- Agent state ≈ workflow state.
- Execution trace ≈ distributed tracing for an external dependency.

## Testing

Run:

```bash
cd backend
npm test
npm run typecheck

cd ../frontend
npm run build
npm run lint
```

Automated backend coverage:

| File | Coverage |
|---|---|
| `calculator.tool.test.ts` | Arithmetic, division by zero, finite numbers, schema constraints |
| `tool-validator.service.test.ts` | Valid JSON, malformed JSON, schema errors, extra fields |
| `tools.registry.test.ts` | Lookup, unknown tools, duplicate names, model schema conversion |
| `tool-executor.service.test.ts` | Success, rejection, unknown tools, execution failure, safe errors |
| `agent.service.test.ts` | No tool, one tool, multiple tool calls, invalid JSON, schema errors, unknown tool, incomplete second round, provider failure, truncation, empty response |
| `llm.service.test.ts` | DeepSeek request shape (`model`, `thinking`, `tool_choice`, `tools`) and completion response mapping through a local HTTP server |

The agent tests use `ScriptedLlmClient`, which records requests and returns scripted responses or errors. The adapter test uses a local fake HTTP endpoint and verifies that the OpenAI SDK actually sends DeepSeek's `thinking` field. Neither test spends API credits.

### Manual real-provider verification

After setting `DEEPSEEK_API_KEY` in `backend/.env` and starting the backend:

```bash
curl -s http://127.0.0.1:3001/api/agent/run \
  -H 'Content-Type: application/json' \
  -d '{"message":"Calculate 150 multiplied by 20."}'
```

Expected:

- one `calculate` tool call;
- parsed arguments `{ "operation": "multiply", "a": 150, "b": 20 }`;
- tool result `{ "value": 3000 }`;
- final response mentioning 3,000;
- provider-reported token usage;
- a trace containing real tool-selection, validation, execution, and result events.

If the model answers directly without calling the tool, the system prompt and tool description should be inspected. The tool is selected with `tool_choice: "auto"` deliberately; the playground teaches model selection rather than forcing it.

## Known limitations

- One tool (`calculate`).
- One tool round per run; no complete Agent Loop.
- Tool calls within one model response execute sequentially.
- No application-level retry, timeout, rate-limit, fallback, or idempotency policy yet. The OpenAI SDK's built-in transport retries and default timeout still apply; Stage 4 makes these concerns explicit and observable.
- No human approval or tool permissions yet.
- No cross-run memory; each request starts fresh.
- No SSE/streaming; the UI cannot show live per-step progress.
- DeepSeek thinking mode is disabled in this stage.

## Completion criteria

- [x] Native Node HTTP server with `/health` and `/api/agent/run`.
- [x] Real DeepSeek adapter through the OpenAI SDK, with the key only on the backend.
- [x] Calculator tool with JSON Schema and Zod validation.
- [x] Tool registry and executor with structured statuses.
- [x] Single-round agent flow with correlated tool results.
- [x] Backend-owned trace, timings, and usage.
- [x] Dashboard showing all Stage 1 fields.
- [x] 38 backend tests passing.
- [x] Backend type check passing.
- [x] Frontend production build and lint passing.
- [x] English Stage 1 documentation.
- [ ] Live DeepSeek smoke test with a real API key (manual step).

## Next stage

Stage 2 introduces multiple tools (`calculate`, `get_weather`, `search_database`), dynamic tool selection, and centralized tool routing through the registry.

DeepSeek references:

- [Tool Calls guide](https://api-docs.deepseek.com/guides/tool_calls/)
- [Thinking Mode guide](https://api-docs.deepseek.com/guides/thinking_mode/)
- [Chat Completion API reference](https://api-docs.deepseek.com/api/create-chat-completion/)
- [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/)
