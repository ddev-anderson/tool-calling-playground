# Stage 2 — Multiple Tools and Dynamic Tool Selection

**Status:** Implemented, covered by 55 automated backend tests, and verified live against DeepSeek for all three tools. Chat summary is in Portuguese; this document is in English.

> **Post-Stage 3 update:** the weather tool described in this historical Stage 2 document was later upgraded from deterministic mock data to the real Open-Meteo API, with no city allowlist. See the README and Stage 3 document for current behavior.

## Objective

Move from one advertised tool to three, and observe how the model chooses the appropriate capability for a request:

- `calculate`
- `get_weather`
- `search_database`

The model still only proposes tool calls. The backend remains responsible for routing, validation, permissions, and execution.

## What changed from Stage 1

- Added a deterministic mock weather tool.
- Added an in-memory mock customer database tool.
- Registered all three tools in the central `ToolRegistry`.
- Updated the system prompt to explain each tool's purpose and the mock-data policy.
- Added mock-data disclosure to the API results and dashboard.
- Added multiple-tool tests at the unit, executor, and agent levels.
- Updated the UI to display multiple tool calls and results in one run.

The Stage 1 boundary remains: the agent performs one assistant tool-calling turn and one follow-up model call. A second assistant turn requesting more tools is not executed yet; that becomes the full Agent Loop in Stage 3.

## Tool catalog

### `calculate`

```ts
{
  operation: "add" | "subtract" | "multiply" | "divide",
  a: number,
  b: number
}
```

- Real arithmetic in the backend.
- No `eval`.
- Rejects non-finite inputs and non-finite results.
- Division by zero is a safe execution failure returned to the model.

### `get_weather`

```ts
{ city: string }
```

Returns deterministic mock data:

```json
{
  "city": "São Paulo",
  "temperature": 24,
  "unit": "celsius",
  "condition": "Cloudy",
  "mock": true
}
```

Available mock cities:

| Normalized city | Display name | Temperature | Condition |
|---|---|---|---|
| `sao paulo` | São Paulo | 24 °C | Cloudy |
| `rio de janeiro` | Rio de Janeiro | 31 °C | Sunny |
| `london` | London | 15 °C | Rainy |
| `new york` | New York | 18 °C | Partly cloudy |

City normalization is case-insensitive and accent-insensitive. Unknown cities produce a safe `tool_execution_error`; the model can explain that the mock dataset has no record for that city.

The tool description explicitly tells the model that the data is mock and must be presented to the user as such.

### `search_database`

```ts
{ query: string }
```

Searches a small, fictional, in-memory customer database by ID, name, email, plan, or status. Common command words such as `find`, `customer`, `search`, `buscar`, and `cliente` are ignored when extracting search tokens.

Example result:

```json
{
  "query": "customer 123",
  "count": 1,
  "records": [
    {
      "id": "cust_123",
      "name": "Ana Ribeiro",
      "email": "ana.ribeiro@example.com",
      "plan": "pro",
      "status": "active"
    }
  ],
  "mock": true
}
```

No database infrastructure is introduced. The records are compile-time fixtures:
- `cust_123` — Ana Ribeiro
- `cust_456` — Bruno Costa
- `cust_789` — Carla Mendes

An empty search is a successful result with `count: 0` and an empty `records` array, not an execution error.

## Dynamic tool selection

For every run, the registry converts all registered tools into the OpenAI function-tool format:

```json
[
  { "type": "function", "function": { "name": "calculate", ... } },
  { "type": "function", "function": { "name": "get_weather", ... } },
  { "type": "function", "function": { "name": "search_database", ... } }
]
```

All three definitions are sent to DeepSeek in the request. The model uses:

- the user request;
- the system prompt;
- each tool description;
- each JSON Schema;

to decide whether to answer directly or request one or more tools.

`tool_choice` remains `"auto"`. This is deliberate: the playground teaches model selection rather than forcing a tool call. The backend does not contain a conditional that maps "weather" to `get_weather`; the model makes that decision from the advertised contracts.

After the model responds, the backend:

1. reads each `tool_calls[]` entry;
2. looks up its `function.name` in the registry;
3. rejects unknown names;
4. parses `function.arguments` as JSON;
5. validates the parsed value with that tool's Zod schema;
6. executes the corresponding handler;
7. returns one `role: "tool"` message per call.

The registry is the single source of truth for both the model-visible definitions and backend routing.

## Architecture and files

New files:

```text
backend/src/tools/weather.tool.ts       Mock weather schema and handler
backend/src/tools/database.tool.ts      In-memory customer search and schema
backend/src/tools/weather.tool.test.ts
backend/src/tools/database.tool.test.ts
```

Updated files:

```text
backend/src/tools/tools.registry.ts     Registers all three tools
backend/src/agent/agent.service.ts      System prompt describes all capabilities
backend/src/agent/agent.service.test.ts Multiple-tool agent integration test
backend/src/tools/tools.registry.test.ts
frontend/src/App.tsx                    Stage 2 suggestions and badge
frontend/src/components/ExecutionPanel.tsx
frontend/src/components/ToolCallCard.tsx
frontend/src/components/ChatPanel.tsx
frontend/src/utils/toolResults.ts       Mock-result detection
frontend/src/styles/index.css           Mock-data badges and notices
README.md
```

No new infrastructure or framework was introduced.

## Execution flow

1. The backend validates the request with Zod.
2. The agent creates a run state and trace.
3. The registry builds the complete tool array.
4. The LLM adapter sends the messages and all three tool definitions to DeepSeek.
5. The model chooses zero, one, or multiple tools.
6. If there are no tool calls, the model's text is the final response.
7. If there are tool calls, the assistant message is appended to the conversation.
8. The executor routes each call to the matching tool, validates its arguments, and executes it.
9. One `tool` message per call is appended, keyed by `tool_call_id`.
10. The model receives the results and produces a final answer.
11. The dashboard renders every tool call and the real trace.

## Live verification

Each request below was executed through the real backend with the configured DeepSeek key. The key was never printed, logged, or sent to the frontend.

| User request | Selected tool | Arguments | Result | Backend execution time |
|---|---|---|---|---|
| “What is the weather in São Paulo?” | `get_weather` | `{ "city": "São Paulo" }` | 24 °C, Cloudy, `mock: true` | 1.62 s |
| “Find customer 123.” | `search_database` | `{ "query": "customer 123" }` | 1 record: Ana Ribeiro (`cust_123`), `mock: true` | 1.61 s |
| “Calculate 150 multiplied by 20.” | `calculate` | `{ "operation": "multiply", "a": 150, "b": 20 }` | `{ "value": 3000 }` | 1.70 s |

All three runs:

- returned HTTP 200;
- had status `success`;
- used two iterations (initial tool request plus follow-up answer);
- produced the ten-event trace:

```text
user_message
llm_request
llm_response
tool_selected
tool_validated
tool_execution
tool_result
llm_request
llm_response
final_response
```

The weather and database final responses explicitly disclosed that the data was mock. Example: “In São Paulo it's currently 24 °C and cloudy — but note this is mock data from the playground, not a live forecast.”

## API contract

The Stage 1 contract is unchanged. The `toolCalls` array can contain more than one record, and each record has the same shape:

- `toolCallId`
- `toolName`
- `rawArguments`
- `arguments`
- `status`
- `result` or `error`
- `iteration`
- `validationTimeMs`
- `executionTimeMs`
- `startedAt` / `finishedAt`

The selected tools are also visible in the `trace` events and in the dashboard's selected-tool chips.

## AI agent concepts learned

- **Multiple tool definitions**: the model sees a catalog, not a single hardcoded function.
- **Tool registry**: a single source of truth for model schemas and backend routing.
- **Dynamic tool selection**: the model chooses a capability from the catalog based on intent and tool descriptions.
- **Tool routing**: the backend resolves `function.name` to a registered handler and rejects unknown names.
- **Tool schema engineering**: descriptions and parameter schemas guide selection; ambiguous descriptions produce worse routing.
- **Multiple tool calls**: one assistant message can request several tools; each result must be correlated by `tool_call_id`.
- **Mock data disclosure**: fictional or deterministic data must be clearly labeled in results and UI; tools should not pretend to be live services.
- **Backend authority**: whatever the model selects, the backend still validates and executes.
- **Validation per tool**: each tool owns its own Zod schema; there is no generic "trusted model input" path.

## Tests

Current total: **55 tests in 8 files**.

New coverage includes:

- Weather:
  - deterministic São Paulo result;
  - accent/case normalization;
  - unknown city safe failure;
  - input schema rejection of empty and extra fields;
  - model-visible function schema.
- Database:
  - customer ID query, including `"customer 123"` and `"Find customer 123"`;
  - name and email searches;
  - empty successful search;
  - input schema rejection;
  - model-visible function schema.
- Registry:
  - all three tools resolve by name;
  - all three are sent in the model tool array;
  - duplicate names are rejected.
- Agent:
  - a single model response can request both `get_weather` and `search_database`;
  - both results are executed and returned as separate `tool` messages in order.

Existing tests cover calculator behavior, JSON parse failures, schema failures, unknown tools, provider errors, truncation, empty responses, and the Stage 1 second-round boundary.

## How to run and test

```bash
cd backend
npm test
npm run typecheck

cd ../frontend
npm run build
npm run lint
```

Start backend and frontend as described in the README, then try:

- “Calculate 150 multiplied by 20.”
- “What is the weather in São Paulo?”
- “Find customer 123.”
- “What is the weather in Atlantis?” — exercises the weather tool's safe unknown-city error.
- “Search for customer 999.” — exercises an empty database result.

## Known limitations

- Only three tools, all deterministic/local except the calculator.
- Weather is intentionally mock data; no external weather API.
- Customer records are fictional; no PostgreSQL or other external database.
- One tool round per run; the full Agent Loop is Stage 3.
- Multiple tool calls within one model response run sequentially; parallelism is Stage 4.
- No application-level retry, timeout, rate-limit, fallback, or idempotency policy yet. The OpenAI SDK's built-in transport retries/timeout remain.
- No human approval or tool permissions yet; Stage 5.
- No cross-run memory and no streaming.
- DeepSeek thinking mode remains disabled.

## Completion criteria

- [x] Three tools registered centrally.
- [x] Each tool works independently.
- [x] Weather and database data are clearly labeled as mock.
- [x] Unknown tool names are rejected safely.
- [x] Invalid arguments are rejected by each tool's Zod schema.
- [x] The dashboard renders multiple tool calls and results.
- [x] Live DeepSeek selection verified for `calculate`, `get_weather`, and `search_database`.
- [x] 55 backend tests passing.
- [x] Backend type check passing.
- [x] Frontend production build and lint passing.
- [x] English Stage 2 documentation.

## Next stage

Stage 3 will turn the single tool round into a complete Agent Loop:

```text
model request → tool calls → tool results → model request → ...
until a final answer or an execution limit
```

That will allow a request to use multiple sequential tool turns and will introduce explicit agent state, iteration limits, and multi-step execution.
