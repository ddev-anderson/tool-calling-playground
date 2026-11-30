import type {
  ExecutionStatus,
  ToolCallStatus,
} from "../types/execution.types";

export type StatusValue = ExecutionStatus | ToolCallStatus;

export function statusLabel(status: StatusValue): string {
  switch (status) {
    case "success":
      return "Success";
    case "failed":
      return "Failed";
    case "rejected":
      return "Rejected";
    case "incomplete":
      return "Incomplete";
    case "awaiting_approval":
      return "Awaiting approval";
    case "running":
      return "Running";
    case "pending":
      return "Pending";
    case "timed_out":
      return "Timed out";
  }
}

export function statusIcon(status: StatusValue): string {
  switch (status) {
    case "success":
      return "✓";
    case "failed":
      return "✕";
    case "rejected":
      return "!";
    case "incomplete":
      return "…";
    case "awaiting_approval":
      return "⏸";
    case "running":
      return "◌";
    case "pending":
      return "•";
    case "timed_out":
      return "◷";
  }
}

export function statusTone(status: StatusValue): string {
  switch (status) {
    case "success":
      return "success";
    case "failed":
      return "failed";
    case "rejected":
      return "rejected";
    case "incomplete":
    case "timed_out":
    case "awaiting_approval":
      return "warning";
    case "running":
      return "running";
    case "pending":
      return "neutral";
  }
}
