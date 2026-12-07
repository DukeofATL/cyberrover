import { describe, expect, it } from "vitest";
import meteo from "../fixtures/conditions/open-meteo.json";
import hourly from "../fixtures/conditions/nws-hourly.json";
import points from "../fixtures/conditions/nws-points.json";
import {
  classifyText,
  classifyWmo,
  dogNotes,
  emptyWeatherCache,
  forecastStops,
  hourFromMeteo,
  hourFromPeriods,
  jacketLevel,
  paddingFor,
  rainGear,
  type StopQuery,
} from "../../src/conditions/weather";
import type { Fetcher } from "../../src/conditions/http";

describe("jacket, rain gear, and the dog", () => {
  it("steps jacket level on feels-like and adds one for the baby", () => {
    expect(jacketLevel(68)).toBe("none");
    expect(jacketLevel(67.9)).toBe("light");
    expect(jacketLevel(55)).toBe("light");
    expect(jacketLevel(54.9)).toBe("jacket");
    expect(jacketLevel(40)).toBe("jacket");
    expect(jacketLevel(39.9)).toBe("heavy");
    expect(jacketLevel(68, true)).toBe("light");
    expect(jacketLevel(55, true)).toBe("jacket");
    expect(jacketLevel(39, true)).toBe("heavy");
  });

  it("flags rain gear at 40% or any rain, snow, or ice", () => {
    expect(rainGear(40, "none")).toBe(true);
    expect(rainGear(39, "none")).toBe(false);
    expect(rainGear(0, "snow")).toBe(true);
    expect(rainGear(0, "ice")).toBe(true);
  });

  it("notes heat above 80F and cold or ice for paws", () => {
    expect(dogNotes(80, "none")).toEqual([]);
    expect(dogNotes(80.1, "none")[0]).toMatch(/Hot for the dog/);
    expect(dogNotes(25, "none")).toEqual([]);
    expect(dogNotes(24.9, "none")[0]).toMatch(/paws/);
    expect(dogNotes(50, "ice")[0]).toMatch(/ice/i);
  });
});

describe("forecast classification", () => {
  it("pads heavy rain, heavy snow, and ice", () => {
    expect(paddingFor("rain", true)).toBe(0.1);
    expect(paddingFor("snow", true)).toBe(0.25);
    expect(paddingFor("ice", true)).toBe(0.4);
    expect(paddingFor("rain", false)).toBe(0);
    expect(classifyText("Heavy Snow")).toEqual({ kind: "snow", heavy: true });
    expect(classifyText("Freezing Rain").kind).toBe("ice");
    expect(classifyWmo(65)).toEqual({ kind: "rain", heavy: true });
    expect(classifyWmo(75)).toEqual({ kind: "snow", heavy: true });
    expect(classifyWmo(67).kind).toBe("ice");
    expect(classifyWmo(1).kind).toBe("none");
  });

  it("picks the NWS hour that covers the ETA", () => {
    const hour = hourFromPeriods(hourly.properties.periods, new Date("2026-12-16T18:30:00-05:00"));
    expect(hour?.tempF).toBe(36);
    expect(hour?.condition).toBe("Heavy snow");
    expect(hour?.windMph).toBe(20);
    expect(hour?.severity).toBe("severe");
    expect(hourFromPeriods(hourly.properties.periods, new Date("2026-12-20T18:00:00-05:00"))).toBeNull();
  });

  it("reads an Open-Meteo hour when NWS has no period", () => {
    const times = meteo.hourly.time;
    const hours = times.map((time, index) => ({
      time,
      tempF: meteo.hourly.temperature_2m[index],
      feelsLikeF: meteo.hourly.apparent_temperature[index],
      windMph: meteo.hourly.wind_speed_10m[index],
      precipProbability: meteo.hourly.precipitation_probability[index],
      code: meteo.hourly.weather_code[index],
    }));
    const rain = hourFromMeteo(hours, new Date("2026-12-16T17:30:00-05:00"));
    expect(rain?.source).toBe("open-meteo");
    expect(rain?.kind).toBe("rain");
    expect(rain?.feelsLikeF).toBe(59.5);
    const snow = hourFromMeteo(hours, new Date("2026-12-16T18:10:00-05:00"));
    expect(snow?.condition).toBe("Heavy snow");
    expect(snow?.tempF).toBe(28.4);
  });
});

describe("stop forecasts", () => {
  it("uses NWS, then Open-Meteo, and applies the baby jacket bump", async () => {
    const fetcher: Fetcher = async (url) => {
      const body = url.includes("open-meteo")
        ? meteo
        : url.includes("/points/")
          ? points
          : url.includes("forecast/hourly")
            ? hourly
            : { features: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    };
    const stops: StopQuery[] = [
      { id: "warm", name: "Daytona", lat: 29.21, lon: -81.02, eta: "2026-12-16T17:30:00-05:00" },
      { id: "cold", name: "Emporia", lat: 36.7, lon: -77.55, eta: "2026-12-16T19:30:00-05:00" },
    ];
    const report = await forecastStops(stops, { baby: true, fetcher, cache: emptyWeatherCache() });
    const warm = report.stops.find((stop) => stop.id === "warm");
    const cold = report.stops.find((stop) => stop.id === "cold");
    expect(warm?.source).toBe("nws");
    expect(warm?.tempF).toBe(72);
    expect(warm?.jacketLevel).toBe("light");
    expect(warm?.rainGear).toBe(false);
    expect(warm?.place).toBe("Daytona");
    expect(cold?.condition).toBe("Ice");
    expect(cold?.jacketLevel).toBe("heavy");
    expect(cold?.rainGear).toBe(true);
    expect(cold?.dogNotes.join(" ")).toMatch(/paws/);
  });

  it("falls through to Open-Meteo when NWS has no matching hour", async () => {
    const fetcher: Fetcher = async (url) => {
      if (url.includes("open-meteo")) return new Response(JSON.stringify(meteo), { status: 200 });
      if (url.includes("/points/")) return new Response(JSON.stringify(points), { status: 200 });
      if (url.includes("forecast/hourly")) return new Response(JSON.stringify({ properties: { periods: [] } }), { status: 200 });
      return new Response("no", { status: 500 });
    };
    const report = await forecastStops(
      [{ id: "fallback", name: "Daytona", lat: 29.21, lon: -81.02, eta: "2026-12-16T17:10:00-05:00" }],
      { fetcher, cache: emptyWeatherCache() },
    );
    expect(report.stops[0].source).toBe("open-meteo");
    expect(report.stops[0].rainGear).toBe(true);
    expect(report.stops[0].jacketLevel).toBe("light");
  });
});

describe("weather alerts", () => {
  it("drops NWS test and exercise messages", async () => {
    const { isRealAlert } = await import("../../src/conditions/weather");
    expect(isRealAlert({ status: "Test", event: "Test Message" })).toBe(false);
    expect(isRealAlert({ status: "Actual", event: "Test Message" })).toBe(false);
    expect(isRealAlert({ status: "Exercise", event: "Winter Storm Warning" })).toBe(false);
    expect(isRealAlert({ status: "Actual", event: "Winter Storm Warning", messageType: "Alert" })).toBe(true);
  });
});
