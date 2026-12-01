# Tool Calling Playground

An educational full-stack laboratory for observing how an LLM requests tools and how a backend validates and executes them.

<img width="1916" height="876" alt="image" src="https://github.com/user-attachments/assets/42bfc2ee-61aa-44f0-a3c4-c833b7c27086" />


> The model proposes. The backend validates, authorizes, and executes.

**Current stage:** Stage 5 — security, permissions, and human control.

## What the playground demonstrates

A single user request produces a complete, inspectable tool-calling run:

1. The user submits a natural-language instruction.
2. The backend sends the conversation and all registered function definitions to DeepSeek.
3. The model either answers directly or returns `tool_calls` for one or more tools.
4. The backend parses each JSON-string argument payload and validates it with Zod.
5. Selected tools execute only after successful validation.
6. Tool calls requested in the same assistant response execute concurrently; calls across iterations remain sequential because the next step depends on the previous result.
7. The backend returns one `tool` message per call, correlated by `tool_call_id`.
8. The model receives the tool results and either requests another tool round or produces the final answer.
9. The Agent Loop repeats within configured iteration and tool-call limits.
10. Tools marked `requiresApproval` pause the run with `awaiting_approval`; the backend releases the action only after a separate human approval decision.
11. The dashboard renders every iteration, parallel batch, retry, timeout, approval, tool result, token total, and backend timing.

The backend never executes model-generated code. Each tool is a normal TypeScript function selected through a central registry.

### Tools

| Tool | Input | Behavior |
|---|---|---|
| `calculate` | `operation`, `a`, `b` | Real arithmetic; rejects division by zero and non-finite values |
| `get_weather` | `city` | Current **real** weather for any city via the Open-Meteo API, including geocoding |
| `search_database` | `query` | Searches an in-memory **fictional** customer database by ID, name, or email |
| `create_note` | `title`, `body`, `idempotencyKey` | Creates a safe in-memory note; repeated keys prevent duplicate side effects |
| `request_sensitive_action` | `action`, `reason` | Simulated sensitive action that **requires backend-enforced human approval** before execution |

Weather data comes from [Open-Meteo](https://open-meteo.com/) and includes provider attribution and the observation time. There is no city allowlist. Customer records are still fictional and include `"mock": true`; the dashboard labels those results as mock data. Notes are process-local and exist only for the lifetime of the backend process. The sensitive action is simulated and has no real side effects.

Each tool declares backend-enforced permissions. `request_sensitive_action` declares `actions:request` and `requiresApproval: true`; without a human approval decision, the executor refuses to run it.

## Architecture

```text
React dashboard
   │  POST /api/agent/run { message }
   ▼
Native Node HTTP server
   │
   ▼
Agent Loop service (bounded iterations)
   │  messages + function definitions
   ▼
DeepSeek via the OpenAI-compatible API
   ▲
   │  assistant message with tool_calls
   ▼
Tool executor
   ├─ registry lookup + permission check
   ├─ JSON.parse + Zod validation
   ├─ requires approval? ── yes ──► pause → human approve/reject → resume
   ├─ selected tool execution
   └─ structured tool result
   │
   ├── more tool rounds / final answer?
   └── limits: max iterations + max tool calls
   │
   ▼
Execution trace and response contract
   │
   ▼
Dashboard renders the backend data
```

### Main components

| Path | Responsibility |
|---|---|
| `backend/src/server.ts` | Native HTTP server, routing, request validation, error envelopes |
| `backend/src/agent/` | Agent Loop, explicit run state, limits, and termination reasons |
| `backend/src/llm/` | DeepSeek adapter using the official `openai` SDK |
| `backend/src/tools/` | Tool definitions, calculator, weather, database, and registry |
| `backend/src/execution/` | Zod validation, execution, timing, structured errors |
| `backend/src/observability/` | Backend-owned trace with real event timestamps |
| `frontend/src/` | React dashboard; rendering only |

## Stack

- Node.js + TypeScript
- Native `node:http` server (no Express, Fastify, or NestJS)
- Official `openai` SDK pointed at DeepSeek's OpenAI-compatible endpoint
- Open-Meteo geocoding and current-weather API for real weather data (no API key)
- Zod for environment, request, tool-argument, and external-weather-response validation
- React + Vite
- Vitest for backend tests
- Plain CSS with a dark developer-tool theme

The project deliberately does not use LangChain, LangGraph, CrewAI, or an SDK tool runner. The customer database is a small in-memory fixture, not PostgreSQL or another external service.

## Prerequisites

- Node.js 22 or newer (tested with Node.js 24.22.1)
- npm
- A DeepSeek API key

## Setup

### Backend

```bash
cd backend
npm install
cp .env.example .env
# Edit backend/.env and set DEEPSEEK_API_KEY
npm run dev
```

The backend listens on `http://127.0.0.1:3001`.

### Frontend

In another terminal:

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

Vite proxies `/api` to the backend, so the browser never receives the DeepSeek key.

### Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DEEPSEEK_API_KEY` | yes | — | DeepSeek credential; backend only |
| `DEEPSEEK_BASE_URL` | no | `https://api.deepseek.com` | OpenAI-compatible endpoint |
| `DEEPSEEK_MODEL` | no | `deepseek-flash` | Model ID |
| `PORT` | no | `3001` | Backend port |
| `MAX_AGENT_ITERATIONS` | no | `6` | Maximum model calls per execution |
| `MAX_TOOL_CALLS` | no | `12` | Maximum executed tool calls per execution |
| `RETRY_MAX_ATTEMPTS` | no | `3` | Attempts for transient provider/tool failures |
| `RETRY_BASE_DELAY_MS` | no | `250` | Initial exponential backoff delay |
| `RETRY_MAX_DELAY_MS` | no | `2000` | Maximum backoff delay |
| `RETRY_JITTER_RATIO` | no | `0.2` | Random jitter applied to backoff |
| `TOOL_DEFAULT_TIMEOUT_MS` | no | `10000` | Default per-tool timeout |
| `RATE_LIMIT_MAX_REQUESTS` | no | `20` | Agent requests allowed per window per client |
| `RATE_LIMIT_WINDOW_MS` | no | `60000` | In-memory rate-limit window |
| `DEEPSEEK_FALLBACK_MODEL` | no | empty | Optional fallback model after retryable primary failure |
| `AGENT_PERMISSIONS` | no | all demo permissions | Comma-separated permissions granted to the backend agent |
| `APPROVAL_TTL_MS` | no | `300000` | Lifetime of a pending human approval |

`deepseek-v4-flash` is accepted by DeepSeek as a legacy alias; the current documented model ID is `deepseek-flash`.

## API

### `GET /health`

```json
{ "status": "ok" }
```

### `POST /api/agent/run`

Request:

```json
{ "message": "Calculate 150 multiplied by 20." }
```

The response is the complete execution contract:

```json
{
  "id": "execution-id",
  "status": "success",
  "userInput": "Calculate 150 multiplied by 20.",
  "provider": "deepseek",
  "model": "deepseek-flash",
  "iterations": 2,
  "toolCalls": [
    {
      "toolCallId": "call-id",
      "toolName": "calculate",
      "rawArguments": "{\"operation\":\"multiply\",\"a\":150,\"b\":20}",
      "arguments": { "operation": "multiply", "a": 150, "b": 20 },
      "status": "success",
      "result": { "value": 3000 },
      "iteration": 1,
      "retryCount": 0,
      "validationTimeMs": 0,
      "executionTimeMs": 0,
      "startedAt": "2026-01-01T00:00:00.000Z",
      "finishedAt": "2026-01-01T00:00:00.000Z"
    }
  ],
  "finalResponse": "150 multiplied by 20 equals 3,000.",
  "usage": {
    "inputTokens": 0,
    "outputTokens": 0,
    "totalTokens": 0
  },
  "executionTimeMs": 0,
  "startedAt": "2026-01-01T00:00:00.000Z",
  "completedAt": "2026-01-01T00:00:00.000Z",
  "limits": {
    "maxIterations": 6,
    "maxToolCalls": 12
  },
  "terminationReason": "final_response",
  "retries": {
    "toolRetries": 0,
    "providerRetries": 0
  },
  "fallbackUsed": false,
  "trace": []
}
```

The values above are illustrative; actual IDs, timings, and token counts come from the real run. A run may contain more than two iterations and more than one tool call. See the Stage 5 document for security, permissions, approvals, and guardrails.

If a tool requires human approval, the initial response is HTTP `202` with:

```json
{
  "status": "awaiting_approval",
  "terminationReason": "approval_pending",
  "completedAt": null,
  "approval": {
    "approvalId": "approval-id",
    "toolCalls": [{ "toolName": "request_sensitive_action", "arguments": {} }],
    "permissions": ["actions:request"],
    "expiresAt": "2026-01-01T00:05:00.000Z"
  }
}
```

### `POST /api/agent/approvals/:approvalId`

A human approves or rejects the paused action:

```json
{ "decision": "approve" }
```

or:

```json
{ "decision": "reject" }
```

The backend validates the pending approval, consumes it exactly once, executes the sensitive tool only on `approve`, and resumes the same Agent Loop. The response is another execution result: `202` if another approval is required, otherwise the final `200` result. The model cannot call this endpoint or approve its own action.

## Tests

```bash
# Backend
cd backend
npm test
npm run typecheck

# Frontend
cd frontend
npm run build
npm run lint
```

Backend tests use an explicit scripted `LlmClient` for agent tests, a local fake HTTP endpoint for the DeepSeek adapter test, and an injected fake weather fetcher for weather/agent tests. They never call the paid DeepSeek API or Open-Meteo. A live provider verification was also run against the configured `.env` key and the real Open-Meteo API, without exposing the key.

Current automated result: **94 backend tests passing**, plus backend type checking and frontend production build/lint.

### Live human-approval verification

Request:

> “Archive the demo workspace because it is no longer needed.”

The first HTTP response was `202` with:

- status `awaiting_approval`;
- termination reason `approval_pending`;
- `completedAt: null`;
- zero executed tool calls;
- one pending `request_sensitive_action` approval;
- required permission `actions:request`;
- an approval ID with a five-minute expiry.

The pending approval was then submitted through:

```http
POST /api/agent/approvals/:approvalId
Content-Type: application/json

{ "decision": "approve" }
```

The backend consumed the approval, executed the simulated sensitive tool, and resumed the Agent Loop. The final response was HTTP `200` with status `success`, one successful `request_sensitive_action` tool call, a final model answer, and `approval` removed from the result.

- Trace included `approval_required` followed by `approval_resolved`.
- The final response explicitly said the action was simulated and had no real side effects.
- Provider usage across the paused and resumed execution: 2,483 input + 133 output = 2,616 tokens.
- Total backend elapsed time across the human pause: 2.93 s.

Automated tests also cover rejection, single-use approval consumption, expired approvals, permission denial, and a prompt-injection attempt that still pauses for human approval.

## Current limitations (Stage 5)

- Five tools; weather is real, but customer records and notes are process-local in-memory fixtures.
- The Agent Loop is bounded by configuration, but it is not persisted across HTTP requests.
- Pending approvals are process-local, single-use, and expire after `APPROVAL_TTL_MS`; a backend restart loses them.
- There is no user authentication or approver identity verification. The approval ID is unguessable, but this is an educational model, not a production authorization system.
- Tool permissions are process configuration, not per-user or per-tenant policies.
- Tool calls within one assistant response execute in parallel; calls across iterations are sequential by design.
- Retries and tool timeouts are implemented, but the underlying timed-out operation is not forcibly cancelled unless the tool itself supports cancellation.
- Rate limiting and note idempotency are in-memory and process-local.
- Fallback is optional and only used when `DEEPSEEK_FALLBACK_MODEL` is configured.
- Prompt injection cannot be eliminated by prompting; the defense here is backend validation, least privilege, approval, and limits.
- No cross-run conversation memory and no streaming.
- DeepSeek thinking mode is disabled in the current stage so the tool-call protocol remains explicit.

## Documentation

- [Stage 1 — First Tool Calling Implementation](docs/stage-01-tool-calling.md)
- [Stage 2 — Multiple Tools and Dynamic Selection](docs/stage-02-multiple-tools.md)
- [Stage 3 — Agent Loop and Multi-step Execution](docs/stage-03-agent-loop.md)
- [Stage 4 — Reliability and Advanced Execution](docs/stage-04-reliability.md)
- [Stage 5 — Security, Permissions, and Human Control](docs/stage-05-security.md)
- [DeepSeek Tool Calls guide](https://api-docs.deepseek.com/guides/tool_calls/)
- [DeepSeek Chat Completion API reference](https://api-docs.deepseek.com/api/create-chat-completion/)

## Learning objectives

- Tool definition, selection, request, validation, execution, result, and final response.
- The difference between model intent and backend authority.
- Multiple tool definitions, a central registry, and dynamic tool selection.
- Agent Loop, ReAct-like observation/action cycles, and task decomposition.
- Explicit Agent State and short-term memory through conversation history.
- Execution limits, termination reasons, and safe stopping.
- Runtime validation of model-generated arguments.
- Tool-call correlation through `tool_call_id`.
- Real external weather data with provider attribution, plus clearly labeled mock customer data.
- Handling external API latency, failures, and response-shape validation.
- Parallel tool execution for independent calls in one model response.
- Retry policies with exponential backoff and jitter for transient failures only.
- Per-tool timeouts, structured error categories, and safe failure handling.
- Idempotency for a safe side-effecting tool.
- In-memory rate limiting and the limits of process-local state.
- Explicit provider fallback without fabricating results.
- Human-in-the-loop approval for sensitive actions.
- Backend-enforced tool permissions and least privilege.
- Defending against prompt injection by placing authority outside the model.
- Auditable approval and security events.
- Backend-owned observability and token accounting.
- Why an LLM must not be trusted as an execution or authorization layer.

## Security notes

- The DeepSeek key lives only in `backend/.env` and is never sent to the frontend.
- Tool arguments are treated as untrusted input: strict JSON parsing and Zod validation happen before execution.
- No tool uses `eval` or executes arbitrary code.
- Weather calls the external Open-Meteo API using the city name; customer records remain local fictional fixtures.
- Open-Meteo responses are validated with Zod before use, and the weather request has an 8-second timeout.
- Tool calls have per-tool execution timeouts; retries are limited to explicitly transient failures.
- Rate limiting is in-memory and per client; it returns `429` and `Retry-After`.
- Note creation requires an idempotency key, preventing duplicate side effects for the same logical operation.
- Fallback is explicit and observable; the backend never fabricates a fallback answer.
- Tools declare backend-enforced permissions; the agent's granted permissions are configured with `AGENT_PERMISSIONS`.
- `request_sensitive_action` requires a separate human approval. The model cannot approve its own request.
- Approvals are single-use, expire, and are consumed by the backend before execution.
- Prompt injection is treated as untrusted input: it cannot bypass permissions, approval, validation, or execution limits.
- Unexpected tool errors are hidden from the model and the client behind safe messages.
- Request bodies are size-limited, and only known routes are served.
- This educational approval model does not provide user authentication or approver identity; do not use it as a production authorization system.
