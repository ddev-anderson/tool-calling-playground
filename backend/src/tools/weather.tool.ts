import { z } from "zod";
import {
  ToolExecutionError,
  TransientToolExecutionError,
  type ToolDefinition,
} from "./tools.types";

const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const WEATHER_PROVIDER = "Open-Meteo";
const WEATHER_ATTRIBUTION = "Weather data by Open-Meteo.com";
const WEATHER_REQUEST_TIMEOUT_MS = 8000;

export type WeatherFetch = (url: URL, init: RequestInit) => Promise<Response>;

const defaultFetch: WeatherFetch = (url, init) => fetch(url, init);

export const WeatherInputSchema = z
  .object({
    city: z.string().trim().min(1).max(120),
  })
  .strict();

export type WeatherInput = z.infer<typeof WeatherInputSchema>;

export interface WeatherResult {
  city: string;
  region: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
  temperature: number;
  unit: "celsius";
  condition: string;
  weatherCode: number;
  observedAt: string;
  timezone: string;
  provider: "Open-Meteo";
  attribution: string;
}

const GeocodingResponseSchema = z.object({
  results: z
    .array(
      z.object({
        name: z.string(),
        latitude: z.number(),
        longitude: z.number(),
        country: z.string().optional(),
        admin1: z.string().optional(),
        timezone: z.string().optional(),
      }),
    )
    .optional(),
});

const ForecastResponseSchema = z.object({
  timezone: z.string(),
  current: z.object({
    time: z.string(),
    temperature_2m: z.number(),
    weather_code: z.number(),
  }),
});

const WEATHER_CODE_CONDITIONS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snow fall",
  73: "Moderate snow fall",
  75: "Heavy snow fall",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

export async function getWeather(
  input: WeatherInput,
  fetcher: WeatherFetch = defaultFetch,
): Promise<WeatherResult> {
  const geocodingUrl = new URL(GEOCODING_URL);
  geocodingUrl.searchParams.set("name", input.city);
  geocodingUrl.searchParams.set("count", "1");
  geocodingUrl.searchParams.set("language", "en");
  geocodingUrl.searchParams.set("format", "json");

  const geocoding = await fetchJson(
    geocodingUrl,
    GeocodingResponseSchema,
    fetcher,
  );
  const location = geocoding.results?.[0];

  if (!location) {
    throw new ToolExecutionError(
      `No location found for city "${input.city}".`,
    );
  }

  const forecastUrl = new URL(FORECAST_URL);
  forecastUrl.searchParams.set("latitude", String(location.latitude));
  forecastUrl.searchParams.set("longitude", String(location.longitude));
  forecastUrl.searchParams.set("current", "temperature_2m,weather_code");
  forecastUrl.searchParams.set("temperature_unit", "celsius");
  forecastUrl.searchParams.set("timezone", "auto");

  const forecast = await fetchJson(
    forecastUrl,
    ForecastResponseSchema,
    fetcher,
  );

  return {
    city: location.name,
    region: location.admin1 ?? null,
    country: location.country ?? null,
    latitude: location.latitude,
    longitude: location.longitude,
    temperature: forecast.current.temperature_2m,
    unit: "celsius",
    condition:
      WEATHER_CODE_CONDITIONS[forecast.current.weather_code] ??
      "Unknown conditions",
    weatherCode: forecast.current.weather_code,
    observedAt: forecast.current.time,
    timezone: forecast.timezone,
    provider: WEATHER_PROVIDER,
    attribution: WEATHER_ATTRIBUTION,
  };
}

export function createWeatherTool(
  fetcher: WeatherFetch = defaultFetch,
): ToolDefinition<WeatherInput> {
  return {
    name: "get_weather",
    description:
      "Return current real weather data for any city using the Open-Meteo API. " +
      "Call this tool whenever the user asks about current weather, temperature, or conditions in a city. " +
      "Mention Open-Meteo as the data source and include the observed time when useful. " +
      "Do not invent weather data.",
    parameters: {
      type: "object",
      properties: {
        city: {
          type: "string",
          description:
            "The city to look up, for example São Paulo, Lisbon, or Tokyo.",
        },
      },
      required: ["city"],
      additionalProperties: false,
    },
    inputSchema: WeatherInputSchema,
    timeoutMs: 10000,
    permissions: ["weather:read"],
    execute: (input) => getWeather(input, fetcher),
  };
}

export const weatherTool = createWeatherTool();

async function fetchJson<T>(
  url: URL,
  schema: z.ZodType<T>,
  fetcher: WeatherFetch,
): Promise<T> {
  let response: Response;

  try {
    response = await fetcher(url, {
      signal: AbortSignal.timeout(WEATHER_REQUEST_TIMEOUT_MS),
      headers: {
        accept: "application/json",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new TransientToolExecutionError(
        "The weather service timed out.",
      );
    }
    throw new TransientToolExecutionError(
      "The weather service could not be reached.",
    );
  }

  if (!response.ok) {
    const message = `The weather service returned HTTP ${response.status}.`;

    if (response.status === 429 || response.status >= 500) {
      throw new TransientToolExecutionError(message);
    }

    throw new ToolExecutionError(message);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ToolExecutionError(
      "The weather service returned invalid JSON.",
    );
  }

  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new ToolExecutionError(
      "The weather service returned an unexpected response.",
    );
  }

  return parsed.data;
}
