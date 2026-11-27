import { describe, expect, it } from "vitest";
import { calculatorTool } from "./calculator.tool";
import { databaseTool } from "./database.tool";
import { noteTool } from "./note.tool";
import { createDefaultToolRegistry, ToolRegistry } from "./tools.registry";
import { weatherTool } from "./weather.tool";

describe("ToolRegistry", () => {
  it("resolves all registered tools by name", () => {
    const registry = createDefaultToolRegistry();

    expect(registry.get("calculate")).toBe(calculatorTool);
    expect(registry.get("get_weather")).toBe(weatherTool);
    expect(registry.get("search_database")).toBe(databaseTool);
    expect(registry.get("create_note")).toBe(noteTool);
    expect(registry.list()).toHaveLength(4);
  });

  it("returns undefined for an unknown tool", () => {
    const registry = createDefaultToolRegistry();

    expect(registry.get("delete_everything")).toBeUndefined();
  });

  it("converts all tools to the OpenAI function tool shape", () => {
    const registry = createDefaultToolRegistry();
    const tools = registry.toModelTools();
    const names = tools.map((tool) => tool.function.name);

    expect(tools).toHaveLength(4);
    expect(names).toEqual([
      "calculate",
      "get_weather",
      "search_database",
      "create_note",
    ]);
    expect(tools[0]?.type).toBe("function");

    for (const tool of tools) {
      expect(tool.function.description).toBeTruthy();
      expect(tool.function.parameters).toMatchObject({
        type: "object",
        additionalProperties: false,
      });
    }
  });

  it("rejects duplicate tool names", () => {
    const registry = new ToolRegistry();
    registry.register(calculatorTool);

    expect(() => registry.register(calculatorTool)).toThrow(
      "Tool already registered",
    );
  });
});
