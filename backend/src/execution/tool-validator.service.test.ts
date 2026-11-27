import { describe, expect, it } from "vitest";
import { calculatorTool } from "../tools/calculator.tool";
import { ToolValidator } from "./tool-validator.service";

describe("ToolValidator", () => {
  const validator = new ToolValidator();

  it("parses JSON and validates the tool schema", () => {
    const result = validator.parseAndValidate(
      calculatorTool,
      JSON.stringify({ operation: "multiply", a: 150, b: 20 }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.arguments).toEqual({
        operation: "multiply",
        a: 150,
        b: 20,
      });
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("rejects malformed JSON before the tool runs", () => {
    const result = validator.parseAndValidate(
      calculatorTool,
      '{"operation": "multiply",',
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.arguments).toBeNull();
      expect(result.error.category).toBe("invalid_arguments_json");
    }
  });

  it("rejects schema violations with a useful error", () => {
    const result = validator.parseAndValidate(
      calculatorTool,
      JSON.stringify({ operation: "power", a: 2, b: 3 }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.category).toBe("validation_error");
      expect(result.error.message).toContain("operation");
      expect(result.arguments).toEqual({
        operation: "power",
        a: 2,
        b: 3,
      });
    }
  });

  it("rejects extra properties", () => {
    const result = validator.parseAndValidate(
      calculatorTool,
      JSON.stringify({
        operation: "add",
        a: 2,
        b: 3,
        unexpected: true,
      }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.category).toBe("validation_error");
    }
  });
});
