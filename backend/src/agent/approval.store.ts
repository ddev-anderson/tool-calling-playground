import { randomUUID } from "node:crypto";
import type { ExecutionTrace } from "../observability/execution-trace.service";
import type {
  AgentRunState,
  ApprovalRequiredBatch,
} from "./agent.types";

export interface PendingApproval {
  approvalId: string;
  executionId: string;
  state: AgentRunState;
  trace: ExecutionTrace;
  batch: ApprovalRequiredBatch;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface ApprovalStoreOptions {
  ttlMs?: number;
  now?: () => number;
}

export class ApprovalError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApprovalError";
  }
}

/**
 * Process-local, single-use approval store. Pending runs contain live state and
 * trace objects, so they disappear if the backend restarts.
 */
export class ApprovalStore {
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: ApprovalStoreOptions = {}) {
    this.ttlMs = options.ttlMs ?? 300_000;
    this.now = options.now ?? Date.now;
  }

  create(
    state: AgentRunState,
    trace: ExecutionTrace,
    batch: ApprovalRequiredBatch,
  ): PendingApproval {
    this.prune();
    const approvalId = randomUUID();
    const now = this.now();
    const pending: PendingApproval = {
      approvalId,
      executionId: state.id,
      state,
      trace,
      batch,
      createdAtMs: now,
      expiresAtMs: now + this.ttlMs,
    };

    this.approvals.set(approvalId, pending);
    return pending;
  }

  take(approvalId: string): PendingApproval | undefined {
    this.prune();
    const pending = this.approvals.get(approvalId);

    if (!pending) {
      return undefined;
    }

    this.approvals.delete(approvalId);

    if (pending.expiresAtMs <= this.now()) {
      return undefined;
    }

    return pending;
  }

  private prune(): void {
    const now = this.now();

    for (const [approvalId, pending] of this.approvals) {
      if (pending.expiresAtMs <= now) {
        this.approvals.delete(approvalId);
      }
    }
  }
}
