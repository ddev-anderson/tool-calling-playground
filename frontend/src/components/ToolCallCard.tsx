import type { ToolCallRecord } from "../types/execution.types";
import { formatDuration, shortId } from "../utils/format";
import {
  getResultProvider,
  isDuplicatePrevented,
  isMockResult,
} from "../utils/toolResults";
import { JsonBlock } from "./JsonBlock";
import { StatusBadge } from "./StatusBadge";

interface ToolCallCardProps {
  toolCall: ToolCallRecord;
}

export function ToolCallCard({ toolCall }: ToolCallCardProps) {
  const rawJsonFailed =
    toolCall.arguments === null &&
    toolCall.error?.category === "invalid_arguments_json";
  const isMockData = isMockResult(toolCall.result);
  const provider = getResultProvider(toolCall.result);
  const duplicatePrevented = isDuplicatePrevented(toolCall.result);

  return (
    <details className="tool-call-card" open>
      <summary>
        <span className="tool-call-title">
          <span className="tool-call-title-name">
            <code>{toolCall.toolName}</code>
            {isMockData ? (
              <span className="data-badge">Mock data</span>
            ) : provider ? (
              <span className="data-badge data-badge--live">
                Live · {provider}
              </span>
            ) : null}
            {duplicatePrevented ? (
              <span className="data-badge data-badge--idempotent">
                Duplicate prevented
              </span>
            ) : null}
          </span>
          <StatusBadge status={toolCall.status} />
        </span>
        <span className="tool-call-meta">
          <span>id {shortId(toolCall.toolCallId)}</span>
          <span>validation {formatDuration(toolCall.validationTimeMs)}</span>
          <span>execution {formatDuration(toolCall.executionTimeMs)}</span>
          <span>retries {toolCall.retryCount}</span>
        </span>
      </summary>

      <div className="tool-call-body">
        {isMockData ? (
          <p className="mock-note">
            Deterministic mock data — not a live customer service.
          </p>
        ) : null}
        <div className="field">
          <span className="field-label">Arguments</span>
          {rawJsonFailed ? (
            <>
              <span className="inline-warning">
                JSON parsing failed before validation.
              </span>
              <pre className="json-block">
                <code>{toolCall.rawArguments || "(empty)"}</code>
              </pre>
            </>
          ) : (
            <JsonBlock value={toolCall.arguments} />
          )}
        </div>

        <div className="field">
          <span className="field-label">
            {toolCall.error ? "Error" : "Tool result"}
          </span>
          {toolCall.error ? (
            <div className="tool-error">
              <strong>{toolCall.error.category}</strong>
              <span>{toolCall.error.message}</span>
              <span className="tool-error-meta">
                retryable: {toolCall.error.retryable ? "yes" : "no"}
              </span>
            </div>
          ) : (
            <JsonBlock value={toolCall.result} emptyLabel="No result returned." />
          )}
        </div>
      </div>
    </details>
  );
}
