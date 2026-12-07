import { describe, expect, it } from "vitest";
import { APP_DEFAULTS, planTrip } from "../src/engine";
import { decisionDeadlines } from "../src/conditions/decisions";
import { deadlineKind, deadlineText } from "../src/rover/deadlines";

describe("deadline text", () => {
  it("reads old saved reasons", () => {
    expect(deadlineKind({ reason: "X is the last place B is still ahead of you. After that the routes have split." })).toBe("pass");
    expect(deadlineKind({ reason: "B and C share the road until Y." })).toBe("split");
  });
  it("names places, never bare letters, and hides a last call for the current pick", () => {
    const report = decisionDeadlines(APP_DEFAULTS, planTrip(APP_DEFAULTS));
    const lines: string[] = [];
    for (const d of report.deadlines) {
      const text = deadlineText(d, APP_DEFAULTS.selections[d.dayId]);
      if (text) lines.push(`${d.dayId} ${text.title} | ${text.detail}`);
      const own = deadlineText(d, d.letter);
      if (deadlineKind(d) === "pass") expect(own).toBeNull();
    }
    for (const line of lines) expect(line).not.toMatch(/last place|ahead of you|until the split/);
    if (process.env.SHOW) throw new Error(lines.join("\n"));
  });
});
