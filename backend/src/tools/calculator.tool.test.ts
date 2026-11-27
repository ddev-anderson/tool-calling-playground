import { describe, expect, it } from "vitest";
import {
  CalculatorInputSchema,
  calculate,
  calculatorTool,
} from "./calculator.tool";
import { ToolExecutionError } from "./tools.types";

describe("calculate", () => {
  const cases = [
    { operation: "add" as const, a: 7, b: 5, expected: 12 },
    { operation: "subtract" as const, a: 7, b: 5, expected: 2 },
    { operation: "multiply" as const, a: 7, b: 5, expected: 35 },
    { operation: "divide" as const, a: 20, b: 4, expected: 5 },
  ];

  for (const testCase of cases) {
    it(`performs ${testCase.operation}`, () => {
      expect(
        calculate({
          operation: testCase.operation,
          a: testCase.a,
          b: testCase.b,
        }),
      ).toEqual({ value: testCase.expected });
    });
  }

  it("calculates 150 multiplied by 20", () => {
    expect(
      calculate({ operation: "multiply", a: 150, b: 20 }),
    ).toEqual({ value: 3000 });
  });

  it("rejects division by zero as an execution failure", () => {
    expect(() =>
      calculate({ operation: "divide", a: 10, b: 0 }),
    ).toThrow(ToolExecutionError);
  });

  it("rejects non-finite results", () => {
    expect(() =>
      calculate({
        operation: "multiply",
        a: Number.MAX_VALUE,
        b: 2,
      }),
    ).toThrow("The result is not a finite number.");
  });
});

describe("CalculatorInputSchema", () => {
  it("accepts a valid calculator input", () => {
    const result = CalculatorInputSchema.safeParse({
      operation: "multiply",
      a: 150,
      b: 20,
    });

    expect(result.success).toBe(true);
  });

  it("rejects an unsupported operation", () => {
    const result = CalculatorInputSchema.safeParse({
      operation: "power",
      a: 2,
      b: 3,
    });

    expect(result.success).toBe(false);
  });

  it("rejects a missing operand", () => {
    const result = CalculatorInputSchema.safeParse({
      operation: "add",
      a: 2,
    });

    expect(result.success).toBe(false);
  });

  it("rejects unexpected extra arguments", () => {
    const result = CalculatorInputSchema.safeParse({
      operation: "add",
      a: 2,
      b: 3,
      shell: "rm -rf /",
    });

    expect(result.success).toBe(false);
  });

  it("rejects non-finite operands", () => {
    const result = CalculatorInputSchema.safeParse({
      operation: "add",
      a: Number.POSITIVE_INFINITY,
      b: 3,
    });

    expect(result.success).toBe(false);
  });
});

describe("calculatorTool definition", () => {
  it("exposes the function schema sent to the model", () => {
    expect(calculatorTool.name).toBe("calculate");
    expect(calculatorTool.parameters).toMatchObject({
      type: "object",
      required: ["operation", "a", "b"],
      additionalProperties: false,
    });
  });
});
