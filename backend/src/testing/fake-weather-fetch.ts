import type { WeatherFetch } from "../tools/weather.tool";

export interface FakeWeatherOptions {
  city?: string;
  region?: string;
  country?: string;
  temperature?: number;
  weatherCode?: number;
  timezone?: string;
  observedAt?: string;
}

export interface FakeWeatherFetcher {
  fetchImpl: WeatherFetch;
  calls: string[];
}

export function createFakeWeatherFetcher(
  options: FakeWeatherOptions = {},
): FakeWeatherFetcher {
  const calls: string[] = [];
  const city = options.city ?? "São Paulo";
  const region = options.region ?? "São Paulo";
  const country = options.country ?? "Brazil";
  const timezone = options.timezone ?? "America/Sao_Paulo";

  const fetchImpl: WeatherFetch = async (url) => {
    calls.push(url.toString());

    if (url.hostname === "geocoding-api.open-meteo.com") {
      return jsonResponse({
        results: [
          {
            name: city,
            latitude: -23.55,
            longitude: -46.63,
            country,
            admin1: region,
            timezone,
          },
        ],
      });
    }

    if (url.hostname === "api.open-meteo.com") {
      return jsonResponse({
        timezone,
        current: {
          time: options.observedAt ?? "2026-11-27T14:00",
          temperature_2m: options.temperature ?? 24,
          weather_code: options.weatherCode ?? 3,
        },
      });
    }

    return jsonResponse({ error: "unexpected host" }, 404);
  };

  return { fetchImpl, calls };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}
