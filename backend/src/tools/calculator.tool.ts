import { z } from "zod";
import { ToolExecutionError, type ToolDefinition } from "./tools.types";

const finiteNumber = z
  .number()
  .refine(Number.isFinite, { message: "Must be a finite number." });

export const CalculatorInputSchema = z
  .object({
    operation: z.enum(["add", "subtract", "multiply", "divide"]),
    a: finiteNumber,
    b: finiteNumber,
  })
  .strict();

export type CalculatorInput = z.infer<typeof CalculatorInputSchema>;

export function calculate(input: CalculatorInput): { value: number } {
  let value: number;

  switch (input.operation) {
    case "add":
      value = input.a + input.b;
      break;
    case "subtract":
      value = input.a - input.b;
      break;
    case "multiply":
      value = input.a * input.b;
      break;
    case "divide":
      if (input.b === 0) {
        throw new ToolExecutionError("Division by zero is not allowed.");
      }
      value = input.a / input.b;
      break;
    default:
      throw new ToolExecutionError("Unsupported arithmetic operation.");
  }

  if (!Number.isFinite(value)) {
    throw new ToolExecutionError("The result is not a finite number.");
  }

  return { value };
}

export const calculatorTool: ToolDefinition<CalculatorInput> = {
  name: "calculate",
  description:
    "Perform basic arithmetic on exactly two numbers: add, subtract, multiply, or divide. " +
    "Call this tool whenever the user asks for a calculation or a numeric operation. " +
    "Do not calculate mentally.",
  parameters: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["add", "subtract", "multiply", "divide"],
        description: "The arithmetic operation to perform.",
      },
      a: {
        type: "number",
        description: "The first operand.",
      },
      b: {
        type: "number",
        description: "The second operand.",
      },
    },
    required: ["operation", "a", "b"],
    additionalProperties: false,
  },
  inputSchema: CalculatorInputSchema,
  timeoutMs: 1000,
  permissions: ["calculation:execute"],
  execute: (input) => calculate(input),
};
