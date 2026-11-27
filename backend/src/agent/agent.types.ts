import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { z } from "zod";
import type {
  AgentLimits,
  ExecutionError,
  ExecutionStatus,
  TerminationReason,
  TokenUsage,
  ToolCallRecord,
} from "../execution/execution.types";
import type { ToolExecutor } from "../execution/tool-executor.service";
import type { LlmClient } from "../llm/llm.types";
import type { ToolRegistry } from "../tools/tools.registry";

export const AgentRunRequestSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, "Message must not be empty.")
      .max(4000, "Message must be at most 4000 characters."),
  })
  .strict();

export type AgentRunRequest = z.infer<typeof AgentRunRequestSchema>;

export interface AgentRunState {
  id: string;
  userInput: string;
  provider: string;
  model: string;
  messages: ChatCompletionMessageParam[];
  iteration: number;
  toolCalls: ToolCallRecord[];
  finalResponse: string | null;
  usage: TokenUsage | null;
  status: ExecutionStatus;
  terminationReason: TerminationReason | null;
  providerRetries: number;
  fallbackUsed: boolean;
  error: ExecutionError | null;
  startedAt: string;
  completedAt: string | null;
}

export interface AgentServiceDependencies {
  llm: LlmClient;
  registry: ToolRegistry;
  executor: ToolExecutor;
  provider: string;
  model: string;
  limits: AgentLimits;
}
