export type ExecutionStatus =
  | "pending"
  | "running"
  | "success"
  | "failed"
  | "rejected"
  | "timed_out"
  | "incomplete";

export type ToolCallStatus =
  | "success"
  | "failed"
  | "rejected"
  | "timed_out";

export type ErrorCategory =
  | "invalid_arguments_json"
  | "validation_error"
  | "unknown_tool"
  | "tool_execution_error"
  | "provider_error"
  | "provider_protocol_error"
  | "incomplete_execution"
  | "execution_limit_exceeded"
  | "timeout"
  | "internal_error";

export interface AgentLimits {
  maxIterations: number;
  maxToolCalls: number;
}

export type TerminationReason =
  | "final_response"
  | "max_iterations"
  | "max_tool_calls"
  | "provider_error"
  | "provider_protocol_error"
  | "internal_error";

export interface ExecutionError {
  category: ErrorCategory;
  message: string;
  retryable: boolean;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface ToolCallRecord {
  toolCallId: string;
  toolName: string;
  rawArguments: string;
  arguments: unknown | null;
  status: ToolCallStatus;
  result?: unknown;
  error?: ExecutionError;
  iteration: number;
  retryCount: number;
  validationTimeMs: number;
  executionTimeMs: number;
  startedAt: string;
  finishedAt: string;
}

export type TraceEventType =
  | "user_message"
  | "llm_request"
  | "llm_response"
  | "tool_selected"
  | "tool_validated"
  | "tool_retry"
  | "tool_execution"
  | "tool_result"
  | "final_response"
  | "error";

export interface TraceEvent {
  type: TraceEventType;
  timestamp: string;
  offsetMs: number;
  iteration: number;
  toolCallId?: string;
  toolName?: string;
  status?: ExecutionStatus | ToolCallStatus;
  durationMs?: number;
  detail?: string;
}

export type TraceEventInput = Omit<TraceEvent, "timestamp" | "offsetMs">;

export type TraceRecorder = (event: TraceEventInput) => void;

export interface RetrySummary {
  toolRetries: number;
  providerRetries: number;
}

export interface AgentExecutionResult {
  id: string;
  status: ExecutionStatus;
  userInput: string;
  provider: string;
  model: string;
  iterations: number;
  toolCalls: ToolCallRecord[];
  finalResponse: string | null;
  usage: TokenUsage | null;
  executionTimeMs: number;
  startedAt: string;
  completedAt: string;
  limits: AgentLimits;
  terminationReason: TerminationReason;
  retries: RetrySummary;
  fallbackUsed: boolean;
  trace: TraceEvent[];
  error?: ExecutionError;
}
