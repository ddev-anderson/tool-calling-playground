import type {
  ChatCompletionFunctionTool,
  ChatCompletionMessageParam,
} from "openai/resources/chat/completions";
import type { TokenUsage } from "../execution/execution.types";

export type LlmFinishReason =
  | "stop"
  | "length"
  | "content_filter"
  | "tool_calls"
  | "insufficient_system_resource"
  | "aborted"
  | "unknown";

export interface LlmToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

export interface LlmCompletionRequest {
  messages: ChatCompletionMessageParam[];
  tools: ChatCompletionFunctionTool[];
}

export interface LlmCompletionResponse {
  content: string | null;
  toolCalls: LlmToolCall[];
  finishReason: LlmFinishReason;
  usage: TokenUsage;
  durationMs: number;
  model: string;
  attempts: number;
  fallbackUsed: boolean;
}

export interface LlmClient {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}

export class LlmProviderError extends Error {
  readonly retryable: boolean;
  readonly status?: number;

  constructor(
    message: string,
    options: { retryable?: boolean; status?: number } = {},
  ) {
    super(message);
    this.name = "LlmProviderError";
    this.retryable = options.retryable ?? false;
    this.status = options.status;
  }
}

export class LlmProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmProtocolError";
  }
}
