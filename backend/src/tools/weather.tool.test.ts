import { describe, expect, it } from "vitest";
import { createFakeWeatherFetcher } from "../testing/fake-weather-fetch";
import { ToolExecutionError } from "./tools.types";
import {
  WeatherInputSchema,
  createWeatherTool,
  getWeather,
  type WeatherFetch,
} from "./weather.tool";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

describe("getWeather", () => {
  it("fetches real weather data through geocoding and forecast", async () => {
    const fake = createFakeWeatherFetcher({
      temperature: 24,
      weatherCode: 3,
    });

    const result = await getWeather(
      { city: "São Paulo" },
      fake.fetchImpl,
    );

    expect(result).toMatchObject({
      city: "São Paulo",
      region: "São Paulo",
      country: "Brazil",
      temperature: 24,
      unit: "celsius",
      condition: "Overcast",
      weatherCode: 3,
      timezone: "America/Sao_Paulo",
      provider: "Open-Meteo",
      attribution: "Weather data by Open-Meteo.com",
    });
    expect("mock" in result).toBe(false);
    expect(fake.calls).toHaveLength(2);

    const geocodingUrl = new URL(fake.calls[0]!);
    expect(geocodingUrl.hostname).toBe("geocoding-api.open-meteo.com");
    expect(geocodingUrl.searchParams.get("name")).toBe("São Paulo");

    const forecastUrl = new URL(fake.calls[1]!);
    expect(forecastUrl.hostname).toBe("api.open-meteo.com");
    expect(forecastUrl.searchParams.get("current")).toBe(
      "temperature_2m,weather_code",
    );
    expect(forecastUrl.searchParams.get("temperature_unit")).toBe(
      "celsius",
    );
  });

  it("supports any city instead of a fixed allowlist", async () => {
    const fake = createFakeWeatherFetcher({
      city: "Lisbon",
      region: "Lisbon",
      country: "Portugal",
      temperature: 17.4,
      weatherCode: 1,
    });

    const result = await getWeather({ city: "Lisbon" }, fake.fetchImpl);

    expect(result).toMatchObject({
      city: "Lisbon",
      region: "Lisbon",
      country: "Portugal",
      temperature: 17.4,
      condition: "Mainly clear",
      provider: "Open-Meteo",
    });
    expect(new URL(fake.calls[0]!).searchParams.get("name")).toBe(
      "Lisbon",
    );
  });

  it("returns a safe error when geocoding finds no location", async () => {
    const fetcher: WeatherFetch = async () =>
      jsonResponse({ results: [] });

    await expect(
      getWeather({ city: "Atlantis" }, fetcher),
    ).rejects.toThrow(ToolExecutionError);
    await expect(
      getWeather({ city: "Atlantis" }, fetcher),
    ).rejects.toThrow('No location found for city "Atlantis".');
  });

  it("returns a safe error for an HTTP failure", async () => {
    const fetcher: WeatherFetch = async () =>
      new Response("{}", { status: 503 });

    await expect(
      getWeather({ city: "Lisbon" }, fetcher),
    ).rejects.toThrow("The weather service returned HTTP 503.");
  });

  it("rejects an unexpected external response shape", async () => {
    const fetcher: WeatherFetch = async () =>
      jsonResponse({ results: [{ name: "Lisbon" }] });

    await expect(
      getWeather({ city: "Lisbon" }, fetcher),
    ).rejects.toThrow(
      "The weather service returned an unexpected response.",
    );
  });

  it("reports a timeout safely", async () => {
    const timeoutError = new Error("request timed out");
    timeoutError.name = "TimeoutError";
    const fetcher: WeatherFetch = async () => {
      throw timeoutError;
    };

    await expect(
      getWeather({ city: "Lisbon" }, fetcher),
    ).rejects.toThrow("The weather service timed out.");
  });

  it("reports network failure safely", async () => {
    const fetcher: WeatherFetch = async () => {
      throw new Error("network down");
    };

    await expect(
      getWeather({ city: "Lisbon" }, fetcher),
    ).rejects.toThrow("The weather service could not be reached.");
  });
});

describe("WeatherInputSchema", () => {
  it("accepts a city", () => {
    expect(
      WeatherInputSchema.safeParse({ city: "Lisbon" }).success,
    ).toBe(true);
  });

  it("rejects an empty city", () => {
    expect(WeatherInputSchema.safeParse({ city: "   " }).success).toBe(
      false,
    );
  });

  it("rejects extra arguments", () => {
    expect(
      WeatherInputSchema.safeParse({
        city: "Lisbon",
        units: "fahrenheit",
      }).success,
    ).toBe(false);
  });
});

describe("createWeatherTool", () => {
  it("describes the real Open-Meteo data source", () => {
    const fake = createFakeWeatherFetcher();
    const tool = createWeatherTool(fake.fetchImpl);

    expect(tool.name).toBe("get_weather");
    expect(tool.description).toContain("Open-Meteo");
    expect(tool.description).not.toContain("mock");
    expect(tool.parameters).toMatchObject({
      type: "object",
      required: ["city"],
      additionalProperties: false,
    });
  });
});
