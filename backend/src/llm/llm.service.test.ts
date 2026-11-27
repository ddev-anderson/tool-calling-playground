import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { createDefaultToolRegistry } from "../tools/tools.registry";
import { DeepSeekLlmService } from "./llm.service";

describe("DeepSeekLlmService", () => {
  it("sends the DeepSeek request shape and maps the completion response", async () => {
    let capturedBody: unknown;

    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      capturedBody = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "chatcmpl-test",
          object: "chat.completion",
          created: 1,
          model: "deepseek-flash",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "calculate",
                      arguments: JSON.stringify({
                        operation: "add",
                        a: 1,
                        b: 2,
                      }),
                    },
                  },
                ],
              },
              finish_reason: "tool_calls",
              logprobs: null,
            },
          ],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
          },
        }),
      );
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });

    try {
      const address = server.address() as AddressInfo;
      const service = new DeepSeekLlmService({
        apiKey: "test-key",
        baseUrl: `http://127.0.0.1:${address.port}`,
        model: "deepseek-flash",
      });
      const registry = createDefaultToolRegistry();

      const result = await service.complete({
        messages: [{ role: "user", content: "Calculate 1 + 2." }],
        tools: registry.toModelTools(),
      });

      const requestBody = capturedBody as {
        model?: unknown;
        thinking?: unknown;
        tool_choice?: unknown;
        tools?: unknown;
      };

      expect(requestBody.model).toBe("deepseek-flash");
      expect(requestBody.thinking).toEqual({ type: "disabled" });
      expect(requestBody.tool_choice).toBe("auto");
      expect(Array.isArray(requestBody.tools)).toBe(true);

      expect(result.finishReason).toBe("tool_calls");
      expect(result.content).toBeNull();
      expect(result.toolCalls).toEqual([
        {
          id: "call_1",
          name: "calculate",
          argumentsJson: JSON.stringify({
            operation: "add",
            a: 1,
            b: 2,
          }),
        },
      ]);
      expect(result.usage).toEqual({
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
      });
      expect(result.model).toBe("deepseek-flash");
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(result.attempts).toBe(1);
      expect(result.fallbackUsed).toBe(false);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  });

  it("retries transient provider failures with the configured policy", async () => {
    let requestCount = 0;

    const server = createServer(async (request, response) => {
      for await (const _chunk of request) {
        // Consume the request body before responding.
      }
      requestCount += 1;

      if (requestCount < 3) {
        response.writeHead(503, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: {
              message: "temporarily unavailable",
              type: "server_error",
            },
          }),
        );
        return;
      }

      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          id: "chatcmpl-retry",
          object: "chat.completion",
          created: 1,
          model: "deepseek-flash",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: "Recovered after retries.",
              },
              finish_reason: "stop",
              logprobs: null,
            },
          ],
          usage: {
            prompt_tokens: 10,
            completion_tokens: 5,
            total_tokens: 15,
          },
        }),
      );
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });

    try {
      const address = server.address() as AddressInfo;
      const service = new DeepSeekLlmService({
        apiKey: "test-key",
        baseUrl: `http://127.0.0.1:${address.port}`,
        model: "deepseek-flash",
        retryPolicy: {
          maxAttempts: 3,
          baseDelayMs: 0,
          maxDelayMs: 0,
          jitterRatio: 0,
        },
      });

      const result = await service.complete({
        messages: [{ role: "user", content: "Recover." }],
        tools: [],
      });

      expect(result.content).toBe("Recovered after retries.");
      expect(result.finishReason).toBe("stop");
      expect(result.attempts).toBe(3);
      expect(requestCount).toBe(3);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    }
  });
});
