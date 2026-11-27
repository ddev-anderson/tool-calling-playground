# Stage 4 — Reliability and Advanced Execution

**Status:** Implemented, covered by 81 automated backend tests, and verified live for parallel weather calls and HTTP rate limiting. Chat summary is in Portuguese; this document is in English.

## Objective

Harden the Agent Loop for production-like failure modes without hiding behavior:

- execute independent tool calls concurrently;
- retry only transient failures;
- enforce timeouts;
- classify errors consistently;
- prevent duplicate side effects with idempotency;
- rate-limit incoming agent requests;
- fall back explicitly when the primary model fails;
- expose every reliability decision in the dashboard.

The model remains the proposer. The backend remains the authority for validation, execution, retries, limits, and fallback.

## What was implemented

### 1. Parallel tool execution

Independent tool calls in the same assistant response are executed concurrently through `ToolExecutor.executeBatch()` using `Promise.allSettled`.

- Result order is preserved and every result is associated with its original `tool_call_id`.
- One failed call does not discard the results of the others.
- Tool calls across Agent Loop iterations remain sequential because the next model call depends on the previous observations.
- Calls within one assistant response are treated as independent by contract. If a task has a real dependency, the model must express it across iterations.

The dashboard groups tool calls by iteration and labels groups with multiple calls as **Parallel batch**.

### 2. Retries with backoff and jitter

`backend/src/execution/retry.ts` defines a shared `RetryPolicy` and server-side defaults:

| Variable | Default | Meaning |
|---|---|---|
| `RETRY_MAX_ATTEMPTS` | 3 | Total attempts, including the first |
| `RETRY_BASE_DELAY_MS` | 250 | Initial backoff delay |
| `RETRY_MAX_DELAY_MS` | 2000 | Backoff ceiling |
| `RETRY_JITTER_RATIO` | 0.2 | Random jitter around each delay |

Backoff is exponential with bounded jitter:

```text
delay = min(maxDelay, baseDelay × 2^(failedAttempt - 1))
delay += delay × jitterRatio × random(-1, 1)
```

#### Tool retries

The weather tool marks only transient failures as retryable:

- network unreachable;
- provider timeout;
- HTTP 429;
- HTTP 5xx.

Validation failures, unknown tools, invalid JSON, a missing city, malformed provider responses, calculator division by zero, and other deterministic errors are not retried.

Retries are recorded as `tool_retry` trace events. Each tool record includes a `retryCount`.

#### Provider retries

The DeepSeek adapter disables the OpenAI SDK's internal retries (`maxRetries: 0`) and applies the same application-level policy. This makes the attempt count observable: each `LlmCompletionResponse` includes `attempts`, and the trace records it.

### 3. Per-tool timeouts

Each `ToolDefinition` can declare `timeoutMs`:

| Tool | Timeout |
|---|---|
| `calculate` | 1 s |
| `get_weather` | 10 s per attempt |
| `search_database` | 1 s |
| `create_note` | 1 s |

A default is configured with `TOOL_DEFAULT_TIMEOUT_MS`. Timeouts race the tool promise and produce:

- tool status `timed_out`;
- error category `timeout`;
- a safe error message;
- no fabricated result.

The timeout returns control to the Agent Loop, but JavaScript cannot forcibly cancel an arbitrary promise. The weather tool has its own `AbortSignal.timeout()` for its external HTTP requests. This limitation is documented.

### 4. Structured error categories

The execution contract uses explicit categories, including:

- `invalid_arguments_json`
- `validation_error`
- `unknown_tool`
- `tool_execution_error`
- `timeout`
- `provider_error`
- `provider_protocol_error`
- `execution_limit_exceeded`
- `internal_error`

Tool errors are returned to the model as structured `role: "tool"` messages, so the next iteration can recover or explain the failure. Unexpected internal errors are reduced to safe messages.

### 5. Idempotency

A safe side-effecting tool demonstrates the concept:

```json
{
  "title": "Reliability",
  "body": "Retries must not duplicate side effects.",
  "idempotencyKey": "note-create-1"
}
```

`create_note` stores notes in an in-memory `NoteStore`:

- first call with a key creates the note;
- repeated calls with the same key return the same note with `duplicatePrevented: true`;
- different keys create different notes.

This avoids duplicate side effects caused by repeated tool calls or retry/replay behavior. The note data is process-local and intentionally not persistent.

### 6. Rate limiting

`InMemoryRateLimiter` implements a sliding window per client IP:

- configurable with `RATE_LIMIT_MAX_REQUESTS` and `RATE_LIMIT_WINDOW_MS`;
- rejects excess requests with HTTP `429`;
- returns `Retry-After`;
- returns a structured `rate_limited` error envelope.

This is intentionally process-local. In a multi-instance deployment, each instance would have independent counters; a shared store such as Redis would be required for global enforcement.

### 7. Provider fallback

`FallbackLlmService` wraps a primary `LlmClient` and a secondary one.

- Primary success: fallback is not called.
- Primary returns a retryable `LlmProviderError`: the fallback is attempted.
- Primary returns a non-retryable error: fallback is not called.
- Fallback failure: the failure is surfaced; no answer is fabricated.
- The final response includes `fallbackUsed: true` and the actual fallback model.

Fallback is enabled only when `DEEPSEEK_FALLBACK_MODEL` is configured and differs from the primary model. Automated tests cover the wrapper; the live verification below did not induce a provider failure.

### 8. Observability

The execution result adds:

```json
{
  "retries": {
    "toolRetries": 0,
    "providerRetries": 0
  },
  "fallbackUsed": false
}
```

The dashboard displays:

- total retries, split into tool and provider retries;
- fallback usage;
- parallel batches grouped by iteration;
- per-tool retry count;
- timeout status and error category;
- idempotent duplicate prevention;
- provider attempt/fallback metadata in LLM trace events.

## Architecture and files

New:

```text
backend/src/execution/retry.ts
backend/src/execution/rate-limiter.service.ts
backend/src/llm/fallback-llm.service.ts
backend/src/tools/note.tool.ts
```

Updated:

```text
backend/src/execution/tool-executor.service.ts   Retry, timeout, batch execution
backend/src/execution/execution.types.ts         New statuses, retries, fallback fields
backend/src/llm/llm.service.ts                   Provider retries and attempts
backend/src/tools/tools.types.ts                 Timeout and transient error types
backend/src/tools/*.tool.ts                      Timeouts and transient weather errors
backend/src/tools/tools.registry.ts              create_note registration
backend/src/agent/agent-loop.service.ts          Parallel batch execution
backend/src/agent/agent.service.ts               Retry/fallback propagation
backend/src/config/env.ts                        Reliability and rate-limit config
backend/src/server.ts                            Rate limiter and fallback composition
frontend/src/components/*                        Parallel groups, retries, fallback, timeout UI
```

## Live verification

### Parallel batch

Request:

> “Get the current weather in Lisbon and Tokyo in the same response, then tell me both temperatures.”

DeepSeek returned two `get_weather` calls in the **same assistant response**, so they were executed as one parallel batch.

| Tool call | Iteration | Result | Duration |
|---|---|---|---|
| Lisbon | 1 | 15.2 °C, Partly cloudy, Open-Meteo | 1.405 s |
| Tokyo | 1 | 9 °C, Moderate rain, Open-Meteo | 1.447 s |

The tool executions overlapped. The run had two model iterations and completed in 3.44 s total, using 2,419 provider tokens. Status was `success`, retries were 0/0, and fallback was not used.

### Rate limiting

The server was started with:

```env
RATE_LIMIT_MAX_REQUESTS=1
RATE_LIMIT_WINDOW_MS=60000
```

The next request received:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 57
```

```json
{
  "error": {
    "code": "rate_limited",
    "message": "Too many agent requests. Retry after 57 seconds.",
    "details": { "retryAfterSeconds": 57 }
  }
}
```

### Automated verification

Automated tests cover:

- concurrent batch execution with overlapping tool durations;
- transient retry success and exhaustion;
- non-transient failures not being retried;
- tool timeout status and error category;
- provider retry attempts against a local fake HTTP server;
- fallback wrapper behavior for retryable/non-retryable errors;
- idempotent note creation and duplicate prevention;
- rate-limit allow/reject/window behavior;
- retry backoff and jitter calculations;
- agent propagation of retries and fallback usage.

## Tests

Current total: **81 tests in 12 files**.

```bash
cd backend
npm test
npm run typecheck

cd ../frontend
npm run build
npm run lint
```

Tests never call DeepSeek or Open-Meteo. The agent uses a scripted LLM, the provider adapter uses a local HTTP server, and weather uses an injected fake fetcher.

## How to run and test

Start backend and frontend as described in the README.

Try:

- “Get the current weather in Lisbon and Tokyo in the same response.”
- “Create a note titled Test with body hello and idempotencyKey note-1.”
- “Find customer 123 and calculate 150 multiplied by 20.”
- Reduce `RETRY_MAX_ATTEMPTS` and configure a tool failure to observe retry traces.
- Set `RATE_LIMIT_MAX_REQUESTS=1` and send a second request to observe `429`.
- Set `DEEPSEEK_FALLBACK_MODEL=deepseek-v4-pro` to enable the optional provider fallback; induce a retryable primary failure to observe it.
- Lower `TOOL_DEFAULT_TIMEOUT_MS` or a tool-specific timeout to observe `timed_out`.

## AI engineering concepts learned

- **Parallelism is only safe for independent operations.** Same-turn tool calls can be concurrent; dependent steps require separate iterations.
- **`Promise.allSettled` preserves partial success.** One tool failure does not erase other results.
- **Retries are policy, not optimism.** Only classified transient failures are retried; validation and authorization errors are not.
- **Backoff and jitter prevent retry storms.**
- **Timeouts bound waiting**, but cancellation requires cooperation from the underlying operation.
- **Idempotency keys prevent duplicate side effects** when the same logical operation is replayed.
- **Rate limiting is a backend control**, not a prompt instruction, and in-memory limits are not distributed.
- **Fallback must be explicit.** A failed primary provider may use a secondary model, but the system must not silently fabricate an answer.
- **Reliability decisions must be observable**: retries, attempts, timeouts, fallback, parallel batches, and termination reasons all appear in the trace and UI.

## Known limitations

- Rate limiting and note idempotency are process-local; a distributed deployment needs shared state.
- Tool timeout does not universally cancel the underlying operation.
- Only a subset of tool errors is marked transient.
- The fallback model is optional and shares the same DeepSeek endpoint/key.
- There is no durable execution, retry queue, or persisted idempotency store.
- No human approval or permissions yet; Stage 5.
- No cross-run memory and no streaming.
- DeepSeek thinking mode remains disabled.

## Completion criteria

- [x] Independent tool calls in one response execute concurrently with `allSettled`.
- [x] Results remain correlated and ordered.
- [x] Transient tool failures retry with exponential backoff and jitter.
- [x] Non-transient failures do not retry.
- [x] Provider calls retry transient failures with observable attempt counts.
- [x] Per-tool timeouts produce `timed_out` and `timeout`.
- [x] Error categories are structured and shown in the UI.
- [x] A safe idempotency example prevents duplicate side effects.
- [x] In-memory rate limiting returns `429` with `Retry-After`.
- [x] Optional provider fallback is explicit and tested.
- [x] Dashboard shows retries, fallback, parallel batches, and timeouts.
- [x] 81 backend tests passing.
- [x] Backend type check passing.
- [x] Frontend production build and lint passing.
- [x] Live parallel weather and rate-limit verification passed.
- [x] English Stage 4 documentation.

## Next stage

Stage 5 adds security boundaries and human control:

- human-in-the-loop approval for a sensitive simulated tool;
- guardrails for input/output size and format;
- tool permissions enforced in the backend;
- prompt-injection defenses and least privilege;
- audit information in the UI;
- tests and English documentation.
