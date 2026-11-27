import type {
  ExecutionStatus,
  ToolCallStatus,
} from "../types/execution.types";
import { statusIcon, statusLabel, statusTone } from "../utils/status";

interface StatusBadgeProps {
  status: ExecutionStatus | ToolCallStatus;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  return (
    <span className={`status-badge status-badge--${statusTone(status)}`}>
      <span className="status-badge-icon" aria-hidden="true">
        {statusIcon(status)}
      </span>
      {statusLabel(status)}
    </span>
  );
}
