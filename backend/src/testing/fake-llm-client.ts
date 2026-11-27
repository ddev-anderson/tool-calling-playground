import type {
  LlmClient,
  LlmCompletionRequest,
  LlmCompletionResponse,
  LlmToolCall,
} from "../llm/llm.types";

export type ScriptedLlmStep = LlmCompletionResponse | Error;

export class ScriptedLlmClient implements LlmClient {
  readonly requests: LlmCompletionRequest[] = [];
  private readonly steps: ScriptedLlmStep[];

  constructor(steps: ScriptedLlmStep[]) {
    this.steps = [...steps];
  }

  async complete(
    request: LlmCompletionRequest,
  ): Promise<LlmCompletionResponse> {
    this.requests.push({
      messages: structuredClone(request.messages),
      tools: structuredClone(request.tools),
    });

    const step = this.steps.shift();
    if (!step) {
      throw new Error("ScriptedLlmClient has no more scripted responses.");
    }

    if (step instanceof Error) {
      throw step;
    }

    return structuredClone(step);
  }

  get callCount(): number {
    return this.requests.length;
  }
}

export function llmResponse(
  overrides: Partial<LlmCompletionResponse> = {},
): LlmCompletionResponse {
  return {
    content: "Final answer.",
    toolCalls: [],
    finishReason: "stop",
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
    },
    durationMs: 25,
    model: "deepseek-flash",
    attempts: 1,
    fallbackUsed: false,
    ...overrides,
  };
}

export function toolCall(
  id: string,
  name: string,
  args: unknown,
): LlmToolCall {
  return {
    id,
    name,
    argumentsJson: JSON.stringify(args),
  };
}

export function rawToolCall(
  id: string,
  name: string,
  argumentsJson: string,
): LlmToolCall {
  return { id, name, argumentsJson };
}
