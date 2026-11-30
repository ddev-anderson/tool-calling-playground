import type { AgentExecutionResult } from "../types/execution.types";

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

export type ApprovalDecision = "approve" | "reject";

export async function runAgent(
  message: string,
): Promise<AgentExecutionResult> {
  let response: Response;

  try {
    response = await fetch("/api/agent/run", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ message }),
    });
  } catch {
    throw new ApiRequestError(
      "Could not reach the backend. Is it running on port 3001?",
      0,
    );
  }

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const envelope = payload as ErrorEnvelope | null;
    throw new ApiRequestError(
      envelope?.error?.message ??
        `The backend request failed with HTTP ${response.status}.`,
      response.status,
    );
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    !("id" in payload)
  ) {
    throw new ApiRequestError(
      "The backend returned an invalid execution payload.",
      response.status,
    );
  }

  return payload as AgentExecutionResult;
}

export async function decideApproval(
  approvalId: string,
  decision: ApprovalDecision,
): Promise<AgentExecutionResult> {
  let response: Response;

  try {
    response = await fetch(
      `/api/agent/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ decision }),
      },
    );
  } catch {
    throw new ApiRequestError(
      "Could not reach the backend to submit the approval.",
      0,
    );
  }

  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok) {
    const envelope = payload as ErrorEnvelope | null;
    throw new ApiRequestError(
      envelope?.error?.message ??
        `The approval request failed with HTTP ${response.status}.`,
      response.status,
    );
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    !("id" in payload)
  ) {
    throw new ApiRequestError(
      "The backend returned an invalid execution payload.",
      response.status,
    );
  }

  return payload as AgentExecutionResult;
}
