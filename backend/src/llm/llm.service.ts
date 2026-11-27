import OpenAI, { APIError } from "openai";
import type {
  ChatCompletion,
  ChatCompletionCreateParamsNonStreaming,
} from "openai/resources/chat/completions";
import type { TokenUsage } from "../execution/execution.types";
import {
  DEFAULT_RETRY_POLICY,
  computeBackoffDelay,
  sleep,
  type RetryPolicy,
} from "../execution/retry";
import {
  LlmProtocolError,
  LlmProviderError,
  type LlmClient,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
  type LlmFinishReason,
  type LlmToolCall,
} from "./llm.types";

interface DeepSeekThinking {
  thinking?: { type: "enabled" | "disabled" };
}

// `thinking` is a DeepSeek extension and is not part of the OpenAI TypeScript
// types. The extension is isolated here in the provider adapter.
type DeepSeekChatCompletionParams = ChatCompletionCreateParamsNonStreaming &
  DeepSeekThinking;

export interface DeepSeekLlmServiceOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  retryPolicy?: RetryPolicy;
}

export class DeepSeekLlmService implements LlmClient {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly retryPolicy: RetryPolicy;

  constructor(options: DeepSeekLlmServiceOptions) {
    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseUrl,
      maxRetries: 0,
    });
    this.model = options.model;
    this.retryPolicy = options.retryPolicy ?? DEFAULT_RETRY_POLICY;
  }

  async complete(
    request: LlmCompletionRequest,
  ): Promise<LlmCompletionResponse> {
    const startedAt = performance.now();
    const params: DeepSeekChatCompletionParams = {
      model: this.model,
      messages: request.messages,
      tools: request.tools,
      tool_choice: "auto",
      // Thinking mode is kept off in Stage 4 so the tool-call protocol stays
      // explicit. With tools enabled, DeepSeek requires replaying
      // reasoning_content across turns when thinking is on.
      thinking: { type: "disabled" },
    };

    let completion: ChatCompletion | undefined;
    let attempts = 0;

    while (attempts < this.retryPolicy.maxAttempts) {
      attempts += 1;
      try {
        completion = await this.client.chat.completions.create(params);
        break;
      } catch (error) {
        if (!(error instanceof APIError)) {
          throw error;
        }

        const providerError = new LlmProviderError(
          error.status
            ? `The model provider request failed (HTTP ${error.status}).`
            : "The model provider request failed.",
          {
            retryable: isTransientStatus(error.status),
            status: error.status,
          },
        );

        if (
          !providerError.retryable ||
          attempts >= this.retryPolicy.maxAttempts
        ) {
          throw providerError;
        }

        const delayMs = computeBackoffDelay(attempts, this.retryPolicy);
        await sleep(delayMs);
      }
    }

    if (!completion) {
      throw new LlmProviderError(
        "The model provider request failed after all retry attempts.",
        { retryable: true },
      );
    }

    const durationMs = Math.round(performance.now() - startedAt);
    const choice = completion.choices[0];

    if (!choice) {
      throw new LlmProtocolError(
        "The model provider returned a response without choices.",
      );
    }

    if (!completion.usage) {
      throw new LlmProtocolError(
        "The model provider returned a response without token usage.",
      );
    }

    const usage: TokenUsage = {
      inputTokens: completion.usage.prompt_tokens,
      outputTokens: completion.usage.completion_tokens,
      totalTokens: completion.usage.total_tokens,
    };

    const toolCalls: LlmToolCall[] = [];
    for (const toolCall of choice.message.tool_calls ?? []) {
      if (toolCall.type !== "function") {
        throw new LlmProtocolError(
          "The model requested a tool type that this playground does not support.",
        );
      }
      toolCalls.push({
        id: toolCall.id,
        name: toolCall.function.name,
        argumentsJson: toolCall.function.arguments,
      });
    }

    return {
      content: choice.message.content ?? null,
      toolCalls,
      finishReason: mapFinishReason(choice.finish_reason),
      usage,
      durationMs,
      model: completion.model || this.model,
      attempts,
      fallbackUsed: false,
    };
  }
}

function mapFinishReason(reason: string | null): LlmFinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "content_filter":
      return "content_filter";
    case "tool_calls":
      return "tool_calls";
    case "insufficient_system_resource":
      return "insufficient_system_resource";
    case "aborted":
      return "aborted";
    default:
      return "unknown";
  }
}

function isTransientStatus(status: number | undefined): boolean {
  // Connection failures often arrive as APIError instances without an HTTP
  // status. They are transient from the client's perspective and should be
  // retried like 408/429/5xx responses.
  if (status === undefined) {
    return true;
  }

  return (
    status === 408 ||
    status === 409 ||
    status === 429 ||
    status >= 500
  );
}
