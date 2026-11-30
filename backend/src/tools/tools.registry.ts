import type { ChatCompletionFunctionTool } from "openai/resources/chat/completions";
import { calculatorTool } from "./calculator.tool";
import { databaseTool } from "./database.tool";
import { noteTool } from "./note.tool";
import { sensitiveActionTool } from "./sensitive-action.tool";
import {
  createWeatherTool,
  weatherTool,
  type WeatherFetch,
} from "./weather.tool";
import type { AnyToolDefinition } from "./tools.types";

export interface ToolRegistryOptions {
  weatherFetcher?: WeatherFetch;
}

export class ToolRegistry {
  private readonly tools = new Map<string, AnyToolDefinition>();

  register(tool: AnyToolDefinition): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  get(name: string): AnyToolDefinition | undefined {
    return this.tools.get(name);
  }

  list(): AnyToolDefinition[] {
    return Array.from(this.tools.values());
  }

  toModelTools(): ChatCompletionFunctionTool[] {
    return this.list().map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }
}

export function createDefaultToolRegistry(
  options: ToolRegistryOptions = {},
): ToolRegistry {
  const registry = new ToolRegistry();
  registry.register(calculatorTool);
  registry.register(
    options.weatherFetcher
      ? createWeatherTool(options.weatherFetcher)
      : weatherTool,
  );
  registry.register(databaseTool);
  registry.register(noteTool);
  registry.register(sensitiveActionTool);
  return registry;
}
