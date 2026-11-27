import type { TraceEvent, TraceEventInput } from "../execution/execution.types";

export class ExecutionTrace {
  private readonly events: TraceEvent[] = [];
  private readonly startedAtMs: number;

  constructor(startedAtMs: number = performance.now()) {
    this.startedAtMs = startedAtMs;
  }

  record(event: TraceEventInput): void {
    this.events.push({
      ...event,
      timestamp: new Date().toISOString(),
      offsetMs: Math.round(performance.now() - this.startedAtMs),
    });
  }

  snapshot(): TraceEvent[] {
    return this.events.map((event) => ({ ...event }));
  }
}
