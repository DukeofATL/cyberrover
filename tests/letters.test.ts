import { describe, expect, it } from "vitest";
import { SHORT_PLACE } from "../src/engine";
import { lettersInShownOrder, shownLetter } from "../src/ui/letters";

describe("option letters by distance", () => {
  it("shows A as the furthest hotel and C as the shortest on every night", () => {
    expect(lettersInShownOrder("WED").map((l) => SHORT_PLACE.WED[l])).toEqual(["Jacksonville", "St. Augustine", "Daytona"]);
    expect(lettersInShownOrder("THU").map((l) => SHORT_PLACE.THU[l])).toEqual(["Newark DE", "Columbia MD", "Colonial Heights"]);
    expect(shownLetter("THU", "A")).toBe("A");
    expect(shownLetter("THU", "C")).toBe("C");
    for (const day of ["MON", "TUE"] as const) expect(new Set(lettersInShownOrder(day).map((l) => shownLetter(day, l)))).toEqual(new Set(["A", "B", "C"]));
  });
});
