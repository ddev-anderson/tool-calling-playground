import { useState } from "react";
import { ChatPanel } from "./components/ChatPanel";
import { ExecutionPanel } from "./components/ExecutionPanel";
import {
  decideApproval,
  runAgent,
  type ApprovalDecision,
} from "./services/api";
import type { ChatEntry } from "./types/ui.types";

const SUGGESTIONS = [
  "Calculate 150 multiplied by 20.",
  "What is the weather in São Paulo?",
  "Find customer 123.",
  "Get the weather in São Paulo and double the temperature.",
  "Archive the demo workspace because it is no longer needed.",
];

function App() {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDecidingApproval, setIsDecidingApproval] = useState(false);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const selectedEntry =
    entries.find((entry) => entry.id === selectedEntryId) ?? null;

  async function submitMessage(rawInput: string): Promise<void> {
    const message = rawInput.trim();
    if (!message || isSubmitting) {
      return;
    }

    const localId = `pending-${crypto.randomUUID()}`;
    const pendingEntry: ChatEntry = {
      id: localId,
      userInput: message,
      status: "running",
    };

    setEntries((current) => [...current, pendingEntry]);
    setSelectedEntryId(localId);
    setInput("");
    setIsSubmitting(true);
    setApprovalError(null);

    try {
      const result = await runAgent(message);

      setEntries((current) =>
        current.map((entry) =>
          entry.id === localId
            ? {
                id: result.id,
                userInput: message,
                status: "complete",
                execution: result,
              }
            : entry,
        ),
      );
      setSelectedEntryId((current) =>
        current === localId ? result.id : current,
      );
    } catch (error) {
      const requestError =
        error instanceof Error
          ? error.message
          : "The backend request failed.";
      setEntries((current) =>
        current.map((entry) =>
          entry.id === localId
            ? { ...entry, status: "request-error", requestError }
            : entry,
        ),
      );
      setInput(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleApprovalDecision(
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<void> {
    if (isDecidingApproval) {
      return;
    }

    setIsDecidingApproval(true);
    setApprovalError(null);

    try {
      const result = await decideApproval(approvalId, decision);

      setEntries((current) =>
        current.map((entry) =>
          entry.id === result.id
            ? {
                id: result.id,
                userInput: entry.userInput,
                status: "complete",
                execution: result,
              }
            : entry,
        ),
      );
      setSelectedEntryId(result.id);
    } catch (error) {
      setApprovalError(
        error instanceof Error
          ? error.message
          : "Unable to submit the approval decision.",
      );
    } finally {
      setIsDecidingApproval(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ›_
          </span>
          <div className="brand-copy">
            <h1>Tool Calling Playground</h1>
            <p>
              See how the model requests tools and how the backend decides what
              runs.
            </p>
          </div>
        </div>
        <span className="stage-badge">
          <span className="stage-badge-index">[5]</span>
          Security
        </span>
      </header>

      <main className="workspace">
        <ChatPanel
          entries={entries}
          selectedEntryId={selectedEntryId}
          onSelectEntry={setSelectedEntryId}
          input={input}
          onInputChange={setInput}
          onSubmit={() => {
            void submitMessage(input);
          }}
          isSubmitting={isSubmitting}
          suggestions={SUGGESTIONS}
          onSuggestion={setInput}
        />
        <ExecutionPanel
          entry={selectedEntry}
          onApprovalDecision={(approvalId, decision) => {
            void handleApprovalDecision(approvalId, decision);
          }}
          isDecidingApproval={isDecidingApproval}
          approvalError={approvalError}
        />
      </main>
    </div>
  );
}

export default App;
