import { describe, expect, it } from "vitest";
import { ExecutionTrace } from "../observability/execution-trace.service";
import type {
  AgentRunState,
  ApprovalRequiredBatch,
} from "./agent.types";
import { ApprovalStore } from "./approval.store";

function fixtures() {
  const state = { id: "execution-1" } as AgentRunState;
  const trace = new ExecutionTrace(0);
  const batch: ApprovalRequiredBatch = {
    iteration: 1,
    toolCalls: [],
    approvalToolCalls: [],
    permissions: ["actions:request"],
  };

  return { state, trace, batch };
}

describe("ApprovalStore", () => {
  it("stores an approval for one-time use", () => {
    const store = new ApprovalStore({ ttlMs: 5000, now: () => 1000 });
    const { state, trace, batch } = fixtures();

    const pending = store.create(state, trace, batch);

    expect(pending.executionId).toBe("execution-1");
    expect(store.take(pending.approvalId)).toBeDefined();
    expect(store.take(pending.approvalId)).toBeUndefined();
  });

  it("does not return an expired approval", () => {
    let now = 1000;
    const store = new ApprovalStore({
      ttlMs: 5000,
      now: () => now,
    });
    const { state, trace, batch } = fixtures();
    const pending = store.create(state, trace, batch);

    now = 7000;

    expect(store.take(pending.approvalId)).toBeUndefined();
  });
});
