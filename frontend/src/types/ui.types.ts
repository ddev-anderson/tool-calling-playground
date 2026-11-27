import type { AgentExecutionResult } from "./execution.types";

export type ChatEntryStatus = "running" | "complete" | "request-error";

export interface ChatEntry {
  id: string;
  userInput: string;
  status: ChatEntryStatus;
  execution?: AgentExecutionResult;
  requestError?: string;
}
