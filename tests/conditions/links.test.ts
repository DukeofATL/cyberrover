import { describe, expect, it } from "vitest";
import { googleMapsUrl, legLinks, wazeUrl } from "../../src/conditions/links";

const from = { lat: 26.32, lon: -80.13 };
const to = { lat: 30.483, lon: -81.651 };
const via = { lat: 29.21, lon: -81.02 };

describe("map deep links", () => {
  it("builds a Google driving link with a waypoint", () => {
    const url = googleMapsUrl(from, to, [via]);
    expect(url).toContain("https://www.google.com/maps/dir/?api=1");
    expect(url).toContain("origin=26.32,-80.13");
    expect(url).toContain("destination=30.483,-81.651");
    expect(url).toContain("travelmode=driving");
    expect(url).toContain("waypoints=29.21,-81.02");
  });

  it("builds a Waze navigation link", () => {
    expect(wazeUrl(from, to)).toBe("https://www.waze.com/ul?from=26.32,-80.13&to=30.483,-81.651&navigate=yes");
  });

  it("pairs both links for a leg", () => {
    const links = legLinks(from, to);
    expect(links.google).toContain("google.com/maps");
    expect(links.waze).toContain("waze.com");
  });
});
