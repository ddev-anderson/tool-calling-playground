import { describe, expect, it } from "vitest";
import { llmResponse } from "../testing/fake-llm-client";
import { FallbackLlmService } from "./fallback-llm.service";
import {
  LlmProviderError,
  type LlmClient,
  type LlmCompletionRequest,
} from "./llm.types";

const request: LlmCompletionRequest = {
  messages: [{ role: "user", content: "Hello" }],
  tools: [],
};

describe("FallbackLlmService", () => {
  it("uses the fallback after a retryable primary failure", async () => {
    let fallbackCalls = 0;
    const primary: LlmClient = {
      complete: async () => {
        throw new LlmProviderError("primary unavailable", {
          retryable: true,
          status: 503,
        });
      },
    };
    const fallback: LlmClient = {
      complete: async () => {
        fallbackCalls += 1;
        return llmResponse({
          model: "deepseek-v4-pro",
          attempts: 1,
        });
      },
    };
    const service = new FallbackLlmService(primary, fallback);

    const result = await service.complete(request);

    expect(result.fallbackUsed).toBe(true);
    expect(result.model).toBe("deepseek-v4-pro");
    expect(fallbackCalls).toBe(1);
  });

  it("does not use the fallback for a non-retryable primary error", async () => {
    let fallbackCalls = 0;
    const primary: LlmClient = {
      complete: async () => {
        throw new LlmProviderError("invalid request", {
          retryable: false,
          status: 400,
        });
      },
    };
    const fallback: LlmClient = {
      complete: async () => {
        fallbackCalls += 1;
        return llmResponse();
      },
    };
    const service = new FallbackLlmService(primary, fallback);

    await expect(service.complete(request)).rejects.toThrow(
      "invalid request",
    );
    expect(fallbackCalls).toBe(0);
  });

  it("does not call the fallback when the primary succeeds", async () => {
    let fallbackCalls = 0;
    const primary: LlmClient = {
      complete: async () => llmResponse(),
    };
    const fallback: LlmClient = {
      complete: async () => {
        fallbackCalls += 1;
        return llmResponse();
      },
    };
    const service = new FallbackLlmService(primary, fallback);

    const result = await service.complete(request);

    expect(result.fallbackUsed).toBe(false);
    expect(fallbackCalls).toBe(0);
  });
});
