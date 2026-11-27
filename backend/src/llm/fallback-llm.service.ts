import {
  LlmProviderError,
  type LlmClient,
  type LlmCompletionRequest,
  type LlmCompletionResponse,
} from "./llm.types";

/**
 * Tries a secondary provider/model only after the primary fails with a
 * retryable provider error. It never fabricates a response: if the fallback
 * also fails, the original/fallback error is surfaced to the agent loop.
 */
export class FallbackLlmService implements LlmClient {
  constructor(
    private readonly primary: LlmClient,
    private readonly fallback: LlmClient,
  ) {}

  async complete(
    request: LlmCompletionRequest,
  ): Promise<LlmCompletionResponse> {
    try {
      const response = await this.primary.complete(request);
      return { ...response, fallbackUsed: false };
    } catch (error) {
      if (!(error instanceof LlmProviderError) || !error.retryable) {
        throw error;
      }

      const response = await this.fallback.complete(request);
      return { ...response, fallbackUsed: true };
    }
  }
}
