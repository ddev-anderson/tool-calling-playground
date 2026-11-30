import type {
  AgentExecutionResult,
  ApprovalRequest,
  ExecutionError,
  ToolCallRecord,
} from "../types/execution.types";
import type { ChatEntry } from "../types/ui.types";
import {
  formatDuration,
  formatTerminationReason,
  formatTimestamp,
  formatTokens,
  shortId,
} from "../utils/format";
import { isMockResult } from "../utils/toolResults";
import { ExecutionStep } from "./ExecutionStep";
import { MetricCard } from "./MetricCard";
import { StatusBadge } from "./StatusBadge";
import { ToolCallCard } from "./ToolCallCard";

interface ExecutionPanelProps {
  entry: ChatEntry | null;
  onApprovalDecision: (
    approvalId: string,
    decision: "approve" | "reject",
  ) => void;
  isDecidingApproval: boolean;
  approvalError: string | null;
}

export function ExecutionPanel({
  entry,
  onApprovalDecision,
  isDecidingApproval,
  approvalError,
}: ExecutionPanelProps) {
  return (
    <section className="panel execution-panel" aria-label="Execution inspector">
      <header className="panel-header">
        <div>
          <h2>Execution inspector</h2>
          <p>Backend-owned trace, metrics, and tool results.</p>
        </div>
        <span className="panel-kicker">Stage 5</span>
      </header>

      <div className="execution-scroll">
        {entry === null ? (
          <EmptyState />
        ) : entry.status === "running" ? (
          <RunningState entry={entry} />
        ) : entry.status === "request-error" ? (
          <RequestErrorState entry={entry} />
        ) : entry.execution ? (
          <ExecutionContent
            execution={entry.execution}
            onApprovalDecision={onApprovalDecision}
            isDecidingApproval={isDecidingApproval}
            approvalError={approvalError}
          />
        ) : (
          <EmptyState />
        )}
      </div>
    </section>
  );
}

function ExecutionContent({
  execution,
  onApprovalDecision,
  isDecidingApproval,
  approvalError,
}: {
  execution: AgentExecutionResult;
  onApprovalDecision: (
    approvalId: string,
    decision: "approve" | "reject",
  ) => void;
  isDecidingApproval: boolean;
  approvalError: string | null;
}) {
  const usageHint = execution.usage ? "Provider-reported" : "Not reported";
  const hasMockData = execution.toolCalls.some((toolCall) =>
    isMockResult(toolCall.result),
  );
  const toolCallGroups = groupToolCallsByIteration(execution.toolCalls);
  const totalRetries =
    execution.retries.toolRetries + execution.retries.providerRetries;

  return (
    <div className="execution-content">
      <div className="execution-topbar">
        <div className="execution-heading">
          <span className="eyebrow">Execution</span>
          <h2 className="execution-title" title={execution.id}>
            {shortId(execution.id)}
          </h2>
          <span className="execution-id">
            Started {formatTimestamp(execution.startedAt)}
          </span>
        </div>
        <StatusBadge status={execution.status} />
      </div>

      <div className="input-card">
        <span className="field-label">User input</span>
        <p>{execution.userInput}</p>
      </div>

      {execution.approval ? (
        <ApprovalCard
          approval={execution.approval}
          onDecision={onApprovalDecision}
          isDeciding={isDecidingApproval}
          error={approvalError}
        />
      ) : null}

      <div className="metrics-grid">
        <MetricCard
          label="Model"
          value={`${execution.provider} · ${execution.model}`}
          hint="OpenAI-compatible API"
        />
        <MetricCard
          label="Execution time"
          value={formatDuration(execution.executionTimeMs)}
          hint="Measured by the backend"
        />
        <MetricCard
          label="Iterations"
          value={String(execution.iterations)}
          hint={`Limit ${execution.limits.maxIterations}`}
        />
        <MetricCard
          label="Tool calls"
          value={String(execution.toolCalls.length)}
          hint={`Limit ${execution.limits.maxToolCalls}`}
        />
        <MetricCard
          label="Termination"
          value={formatTerminationReason(execution.terminationReason)}
          hint="Agent Loop stop reason"
        />
        <MetricCard
          label="Retries"
          value={String(totalRetries)}
          hint={`${execution.retries.toolRetries} tool · ${execution.retries.providerRetries} provider`}
        />
        <MetricCard
          label="Fallback"
          value={execution.fallbackUsed ? "Used" : "None"}
          hint="Secondary model"
        />
        <MetricCard
          label="Input tokens"
          value={formatTokens(execution.usage?.inputTokens)}
          hint={usageHint}
        />
        <MetricCard
          label="Output tokens"
          value={formatTokens(execution.usage?.outputTokens)}
          hint={usageHint}
        />
        <MetricCard
          label="Total tokens"
          value={formatTokens(execution.usage?.totalTokens)}
          hint={usageHint}
        />
      </div>

      <div className="tool-summary">
        <span className="field-label">
          Selected tool{execution.toolCalls.length === 1 ? "" : "s"}
        </span>
        <div className="tool-chips">
          {execution.toolCalls.length === 0 ? (
            <span className="muted">
              No tool selected — the model answered directly.
            </span>
          ) : (
            execution.toolCalls.map((toolCall) => (
              <span key={toolCall.toolCallId} className="tool-chip">
                {toolCall.toolName}
              </span>
            ))
          )}
        </div>
      </div>

      {hasMockData ? (
        <div className="mock-notice">
          <strong>Mock data</strong>
          <span>
            One or more tool results in this run are deterministic educational
            fixtures, not live services.
          </span>
        </div>
      ) : null}

      {execution.error ? (
        <ExecutionErrorCard error={execution.error} />
      ) : null}

      <section className="section" aria-labelledby="timeline-heading">
        <div className="section-heading">
          <h3 id="timeline-heading">Execution timeline</h3>
          <span>{execution.trace.length} events</span>
        </div>
        <ol className="timeline">
          {execution.trace.map((event, index) => (
            <ExecutionStep
              key={`${event.type}-${event.offsetMs}-${event.toolCallId ?? "none"}-${index}`}
              event={event}
            />
          ))}
        </ol>
      </section>

      <section className="section" aria-labelledby="tool-calls-heading">
        <div className="section-heading">
          <h3 id="tool-calls-heading">Tool calls</h3>
          <span>{execution.toolCalls.length}</span>
        </div>
        {execution.toolCalls.length === 0 ? (
          <div className="empty-card">
            {execution.approval
              ? "No tool has executed yet. The sensitive action is waiting for human approval."
              : "No tool selected. The model answered directly."}
          </div>
        ) : (
          toolCallGroups.map((group) => (
            <div className="tool-group" key={group.iteration}>
              <div className="tool-group-header">
                <span>Iteration {group.iteration}</span>
                {group.calls.length > 1 ? (
                  <span className="parallel-badge">
                    Parallel batch · {group.calls.length} calls
                  </span>
                ) : null}
              </div>
              {group.calls.map((toolCall) => (
                <ToolCallCard
                  key={toolCall.toolCallId}
                  toolCall={toolCall}
                />
              ))}
            </div>
          ))
        )}
      </section>

      <section className="section" aria-labelledby="final-response-heading">
        <div className="section-heading">
          <h3 id="final-response-heading">Final response</h3>
        </div>
        {execution.finalResponse ? (
          <div className="response-card">{execution.finalResponse}</div>
        ) : execution.approval ? (
          <div className="empty-card">
            No final response yet. The execution is paused until a human
            approves or rejects the sensitive action.
          </div>
        ) : (
          <div className="empty-card">No final response was produced.</div>
        )}
      </section>

      <p className="timing-note">
        {execution.completedAt
          ? `Completed ${formatTimestamp(execution.completedAt)}`
          : "Paused awaiting human approval"}
        {" · "}total backend time{" "}
        {formatDuration(execution.executionTimeMs)}.
      </p>
    </div>
  );
}

function groupToolCallsByIteration(
  toolCalls: ToolCallRecord[],
): Array<{ iteration: number; calls: ToolCallRecord[] }> {
  const groups = new Map<number, ToolCallRecord[]>();

  for (const toolCall of toolCalls) {
    const existing = groups.get(toolCall.iteration) ?? [];
    existing.push(toolCall);
    groups.set(toolCall.iteration, existing);
  }

  return Array.from(groups.entries()).map(([iteration, calls]) => ({
    iteration,
    calls,
  }));
}

function ApprovalCard({
  approval,
  onDecision,
  isDeciding,
  error,
}: {
  approval: ApprovalRequest;
  onDecision: (approvalId: string, decision: "approve" | "reject") => void;
  isDeciding: boolean;
  error: string | null;
}) {
  return (
    <section className="approval-card" aria-labelledby="approval-heading">
      <div className="approval-header">
        <div>
          <span className="eyebrow">Human approval required</span>
          <h3 id="approval-heading">
            {approval.toolCalls.length} sensitive action
            {approval.toolCalls.length === 1 ? "" : "s"} paused
          </h3>
        </div>
        <StatusBadge status="awaiting_approval" />
      </div>

      <p className="approval-copy">
        The model requested this action. The backend will not execute it
        until you approve it.
      </p>

      <div className="approval-calls">
        {approval.toolCalls.map((toolCall) => (
          <div className="approval-call" key={toolCall.toolCallId}>
            <div className="approval-call-head">
              <code>{toolCall.toolName}</code>
              <span>
                {toolCall.permissions.length > 0
                  ? toolCall.permissions.join(", ")
                  : "no permissions"}
              </span>
            </div>
            <pre className="json-block">
              <code>
                {toolCall.arguments !== null
                  ? JSON.stringify(toolCall.arguments, null, 2)
                  : toolCall.rawArguments || "(empty)"}
              </code>
            </pre>
          </div>
        ))}
      </div>

      <div className="approval-meta">
        <span>
          Required permissions:{" "}
          {approval.permissions.join(", ") || "none"}
        </span>
        <span>Expires: {formatTimestamp(approval.expiresAt)}</span>
      </div>

      {error ? (
        <p className="approval-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="approval-actions">
        <button
          type="button"
          className="primary-button"
          disabled={isDeciding}
          onClick={() => onDecision(approval.approvalId, "approve")}
        >
          {isDeciding ? "Submitting…" : "Approve and execute"}
        </button>
        <button
          type="button"
          className="danger-button"
          disabled={isDeciding}
          onClick={() => onDecision(approval.approvalId, "reject")}
        >
          Reject
        </button>
      </div>

      <p className="approval-note">
        The model cannot approve its own request. The decision is validated
        by the backend and is valid for one use only.
      </p>
    </section>
  );
}

function ExecutionErrorCard({ error }: { error: ExecutionError }) {
  return (
    <div className="error-callout" role="alert">
      <div className="error-callout-head">
        <span className="field-label">Execution error</span>
        <code>{error.category}</code>
      </div>
      <p>{error.message}</p>
      <span className="error-meta">
        Retryable: {error.retryable ? "yes" : "no"}
      </span>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="execution-empty">
      <span className="empty-mark" aria-hidden="true">
        ⌁
      </span>
      <h2>No execution selected</h2>
      <p>
        Send an instruction from the chat. This panel will show the real tool
        calls, validation results, execution durations, token usage, and final
        answer.
      </p>
      <div className="flow-hint" aria-label="Tool calling flow overview">
        <span>User</span>
        <span aria-hidden="true">→</span>
        <span>Model</span>
        <span aria-hidden="true">→</span>
        <span>Tool call</span>
        <span aria-hidden="true">→</span>
        <span>Validate</span>
        <span aria-hidden="true">→</span>
        <span>Execute</span>
        <span aria-hidden="true">→</span>
        <span>Answer</span>
      </div>
      <p className="muted small">
        Static overview. The timeline is rendered only from real backend
        events.
      </p>
    </div>
  );
}

function RunningState({ entry }: { entry: ChatEntry }) {
  return (
    <div className="state-card" aria-live="polite">
      <span className="spinner spinner--large" aria-hidden="true" />
      <span className="eyebrow">Execution in progress</span>
      <h2>Waiting for the backend</h2>
      <p>The backend is waiting for the model and any requested tools.</p>
      <blockquote>{entry.userInput}</blockquote>
      <p className="muted small">
        The full trace is returned when the run completes. Live per-step
        updates would require streaming, which is not part of Stage 1.
      </p>
    </div>
  );
}

function RequestErrorState({ entry }: { entry: ChatEntry }) {
  return (
    <div className="state-card" role="alert">
      <span className="state-icon state-icon--error" aria-hidden="true">
        !
      </span>
      <span className="eyebrow">Request failed</span>
      <h2>No execution trace was created</h2>
      <p>The request failed before the backend produced an execution result.</p>
      <blockquote>{entry.userInput}</blockquote>
      <p className="error-text">
        {entry.requestError ?? "Unknown request error."}
      </p>
    </div>
  );
}
