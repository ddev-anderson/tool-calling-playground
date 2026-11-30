import type { TerminationReason } from "../types/execution.types";

export function formatDuration(milliseconds: number | undefined): string {
  if (milliseconds === undefined) {
    return "—";
  }

  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)} ms`;
  }

  return `${(milliseconds / 1000).toFixed(2)} s`;
}

export function formatOffset(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `+${Math.round(milliseconds)} ms`;
  }

  return `+${(milliseconds / 1000).toFixed(2)} s`;
}

export function formatTokens(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return "—";
  }

  return new Intl.NumberFormat("en-US").format(value);
}

export function formatTimestamp(timestamp: string): string {
  const date = new Date(timestamp);

  if (Number.isNaN(date.getTime())) {
    return timestamp;
  }

  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

export function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 12)}…` : id;
}

export function formatTerminationReason(reason: TerminationReason): string {
  switch (reason) {
    case "final_response":
      return "Final response";
    case "max_iterations":
      return "Max iterations";
    case "max_tool_calls":
      return "Max tool calls";
    case "approval_pending":
      return "Approval pending";
    case "provider_error":
      return "Provider error";
    case "provider_protocol_error":
      return "Provider protocol error";
    case "internal_error":
      return "Internal error";
  }
}
