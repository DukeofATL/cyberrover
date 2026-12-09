import { describe, expect, it } from "vitest";
import { openDuring, parseHours, pickOpen } from "../src/rover/places";

const at = (h: number, m = 0) => h * 60 + m;

describe("place hours", () => {
  it("reads the shapes used in places.json", () => {
    expect(parseHours("Wed 6:30 AM to 10 PM")).toMatchObject({ opens: at(6, 30), closes: at(22) });
    expect(parseHours("Until 1 AM").closes).toBe(at(25));
    expect(parseHours("Wed until 9 PM").closes).toBe(at(21));
    expect(parseHours("Opens 10:30 AM (after you arrive)").opens).toBe(at(10, 30));
    expect(parseHours("24 hours").allDay).toBe(true);
    expect(parseHours("Sunrise to sunset")).toMatchObject({ opens: null, closes: null });
  });

  it("calls a place closed when it shuts as the truck pulls in", () => {
    expect(openDuring({ name: "Dunkin'", hours: "Wed until 9 PM" }, at(21), at(21, 47))).toBe("closed");
    expect(openDuring({ name: "Dunkin'", hours: "Wed until 9 PM" }, at(20, 40), at(21, 20))).toBe("closing");
    expect(openDuring({ name: "Cafe", hours: "Opens 6 AM" }, at(5, 10), at(5, 40))).toBe("closed");
    expect(openDuring({ name: "Wawa", hours: "24 hours" }, at(3), at(3, 30))).toBe("open");
  });

  it("hands over to the backup when the first pick is closed", () => {
    const list = [
      { name: "Dunkin'", hours: "Wed until 9 PM" },
      { name: "Wawa", hours: "24 hours" },
    ];
    const choice = pickOpen(list, at(21), at(21, 47))!;
    expect(choice.pick.name).toBe("Wawa");
    expect(choice.skipped?.name).toBe("Dunkin'");
    expect(pickOpen(list, at(19), at(19, 40))!.pick.name).toBe("Dunkin'");
  });
});
