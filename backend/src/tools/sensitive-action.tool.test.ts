import { describe, expect, it } from "vitest";
import {
  SensitiveActionInputSchema,
  requestSensitiveAction,
  sensitiveActionTool,
} from "./sensitive-action.tool";

describe("requestSensitiveAction", () => {
  it("returns a safe simulated result", () => {
    const result = requestSensitiveAction({
      action: "archive_workspace",
      reason: "The workspace is no longer needed.",
    });

    expect(result).toMatchObject({
      simulated: true,
      action: "archive_workspace",
      status: "executed_after_human_approval",
    });
    expect(result.executedAt).toEqual(expect.any(String));
  });
});

describe("SensitiveActionInputSchema", () => {
  it("accepts a supported action", () => {
    expect(
      SensitiveActionInputSchema.safeParse({
        action: "rotate_demo_credentials",
        reason: "Demo credentials are old.",
      }).success,
    ).toBe(true);
  });

  it("rejects an unknown action", () => {
    expect(
      SensitiveActionInputSchema.safeParse({
        action: "delete_production",
        reason: "Too dangerous.",
      }).success,
    ).toBe(false);
  });

  it("rejects extra properties", () => {
    expect(
      SensitiveActionInputSchema.safeParse({
        action: "archive_workspace",
        reason: "No longer needed.",
        approved: true,
      }).success,
    ).toBe(false);
  });
});

describe("sensitiveActionTool", () => {
  it("requires backend approval and declares its permission", () => {
    expect(sensitiveActionTool.name).toBe("request_sensitive_action");
    expect(sensitiveActionTool.requiresApproval).toBe(true);
    expect(sensitiveActionTool.permissions).toEqual(["actions:request"]);
    expect(sensitiveActionTool.description).toContain("human approval");
  });
});
