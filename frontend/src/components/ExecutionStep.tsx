import type { TraceEvent, TraceEventType } from "../types/execution.types";
import { formatDuration, formatOffset } from "../utils/format";
import { statusTone } from "../utils/status";
import { StatusBadge } from "./StatusBadge";

const EVENT_LABELS: Record<TraceEventType, string> = {
  user_message: "User message",
  llm_request: "Model request",
  llm_response: "Model response",
  tool_selected: "Tool selected",
  tool_validated: "Arguments validated",
  tool_retry: "Tool retry",
  tool_execution: "Tool executed",
  tool_result: "Tool result",
  approval_required: "Approval required",
  approval_resolved: "Approval resolved",
  final_response: "Final response",
  error: "Execution error",
};

interface ExecutionStepProps {
  event: TraceEvent;
}

export function ExecutionStep({ event }: ExecutionStepProps) {
  const dotTone = event.status ? statusTone(event.status) : "neutral";

  return (
    <li className="timeline-step">
      <span
        className={`timeline-dot timeline-dot--${dotTone}`}
        aria-hidden="true"
      />
      <div className="timeline-content">
        <div className="timeline-top">
          <strong>{EVENT_LABELS[event.type]}</strong>
          {event.iteration > 0 ? (
            <span className="iteration-badge">
              iteration {event.iteration}
            </span>
          ) : null}
          {event.status ? <StatusBadge status={event.status} /> : null}
        </div>
        <div className="timeline-meta">
          <span>{formatOffset(event.offsetMs)}</span>
          {event.durationMs !== undefined ? (
            <span>{formatDuration(event.durationMs)}</span>
          ) : null}
          {event.toolName ? <code>{event.toolName}</code> : null}
        </div>
        {event.detail ? <p>{event.detail}</p> : null}
      </div>
    </li>
  );
}
