import { z } from "zod";
import type { ToolDefinition } from "./tools.types";

export const SensitiveActionInputSchema = z
  .object({
    action: z.enum(["archive_workspace", "rotate_demo_credentials"]),
    reason: z.string().trim().min(5).max(300),
  })
  .strict();

export type SensitiveActionInput = z.infer<
  typeof SensitiveActionInputSchema
>;

export interface SensitiveActionResult {
  simulated: true;
  action: SensitiveActionInput["action"];
  status: "executed_after_human_approval";
  executedAt: string;
}

export function requestSensitiveAction(
  input: SensitiveActionInput,
): SensitiveActionResult {
  return {
    simulated: true,
    action: input.action,
    status: "executed_after_human_approval",
    executedAt: new Date().toISOString(),
  };
}

export const sensitiveActionTool: ToolDefinition<SensitiveActionInput> = {
  name: "request_sensitive_action",
  description:
    "Simulate a sensitive workspace action. This tool ALWAYS requires explicit human approval " +
    "in the backend before it can run. It has no real external side effects. " +
    "Call it only when the user explicitly asks for a sensitive action such as archiving the workspace " +
    "or rotating demo credentials. Never claim the action succeeded before approval.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["archive_workspace", "rotate_demo_credentials"],
        description: "The sensitive simulated action to request.",
      },
      reason: {
        type: "string",
        description:
          "Why the action is needed; shown to the human approver.",
      },
    },
    required: ["action", "reason"],
    additionalProperties: false,
  },
  inputSchema: SensitiveActionInputSchema,
  timeoutMs: 1000,
  permissions: ["actions:request"],
  requiresApproval: true,
  execute: (input) => requestSensitiveAction(input),
};
