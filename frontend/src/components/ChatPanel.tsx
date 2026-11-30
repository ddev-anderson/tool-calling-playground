import type { FormEvent, KeyboardEvent } from "react";
import type { ChatEntry } from "../types/ui.types";
import { formatDuration } from "../utils/format";
import { StatusBadge } from "./StatusBadge";

interface ChatPanelProps {
  entries: ChatEntry[];
  selectedEntryId: string | null;
  onSelectEntry: (id: string) => void;
  input: string;
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  suggestions: string[];
  onSuggestion: (value: string) => void;
}

export function ChatPanel({
  entries,
  selectedEntryId,
  onSelectEntry,
  input,
  onInputChange,
  onSubmit,
  isSubmitting,
  suggestions,
  onSuggestion,
}: ChatPanelProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <section className="panel chat-panel" aria-label="Chat and run history">
      <header className="panel-header">
        <div>
          <h2>Chat</h2>
          <p>One request produces one inspectable run.</p>
        </div>
        <span className="panel-kicker">
          {entries.length} {entries.length === 1 ? "run" : "runs"}
        </span>
      </header>

      <div className="chat-history">
        {entries.length === 0 ? (
          <div className="chat-empty">
            <span className="chat-empty-mark" aria-hidden="true">
              ›_
            </span>
            <h3>No runs yet</h3>
            <p>
              Ask for a calculation, weather, or customer lookup. You will see
              the model request, tool selection, validation, execution, and the
              final answer.
            </p>
          </div>
        ) : (
          entries.map((entry) => {
            const isSelected = entry.id === selectedEntryId;
            const execution = entry.execution;

            return (
              <button
                key={entry.id}
                type="button"
                className="chat-entry"
                aria-pressed={isSelected}
                onClick={() => onSelectEntry(entry.id)}
              >
                <span className="chat-entry-top">
                  <span className="chat-entry-label">You</span>
                  {entry.status === "running" ? (
                    <StatusBadge status="running" />
                  ) : entry.status === "request-error" ? (
                    <StatusBadge status="failed" />
                  ) : execution ? (
                    <StatusBadge status={execution.status} />
                  ) : null}
                </span>
                <span className="chat-entry-input">{entry.userInput}</span>
                <span className="chat-entry-response">
                  {entry.status === "running" ? (
                    <span className="chat-running">
                      <span className="spinner" aria-hidden="true" />
                      Running execution…
                    </span>
                  ) : entry.status === "request-error" ? (
                    <span className="chat-error">
                      {entry.requestError ?? "The request failed."}
                    </span>
                  ) : execution?.status === "awaiting_approval" ? (
                    <span className="chat-approval">
                      Awaiting human approval for{" "}
                      {execution.approval?.toolCalls
                        .map((toolCall) => toolCall.toolName)
                        .join(", ") ?? "a sensitive action"}
                      .
                    </span>
                  ) : execution?.finalResponse ? (
                    execution.finalResponse
                  ) : (
                    <span className="chat-error">
                      {execution?.error?.message ?? "No final response."}
                    </span>
                  )}
                </span>
                {execution ? (
                  <span className="chat-entry-meta">
                    {execution.toolCalls.length} tool{" "}
                    {execution.toolCalls.length === 1 ? "call" : "calls"} ·{" "}
                    {formatDuration(execution.executionTimeMs)}
                    {execution.approval ? " · approval pending" : ""}
                  </span>
                ) : null}
              </button>
            );
          })
        )}
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="chat-input">
          Instruction for the agent
        </label>
        <textarea
          id="chat-input"
          value={input}
          onChange={(event) => onInputChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Calculate 150 multiplied by 20."
          rows={3}
          maxLength={4000}
          disabled={isSubmitting}
        />
        <div className="composer-row">
          <span className="hint">Enter to send · Shift+Enter for a new line</span>
          <button
            type="submit"
            className="primary-button"
            disabled={isSubmitting || input.trim().length === 0}
          >
            {isSubmitting ? "Running…" : "Run agent"}
          </button>
        </div>
      </form>

      {entries.length === 0 ? (
        <div className="suggestions" aria-label="Example requests">
          <span className="suggestions-label">Try:</span>
          {suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="suggestion"
              onClick={() => onSuggestion(suggestion)}
              disabled={isSubmitting}
            >
              {suggestion}
            </button>
          ))}
        </div>
      ) : null}

      <p className="panel-note">
        Each run is independent. This history is a visual log; the backend does
        not carry memory across runs yet.
      </p>
    </section>
  );
}
