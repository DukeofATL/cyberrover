import { dayTone, type DayPlan } from "../engine";
import type { Tone } from "../ui/display";
import { Icon } from "../ui/icons";

export function StatusChip({ tone, day }: { tone?: Tone; day?: DayPlan }) {
  const resolved = tone ?? (day ? dayTone(day) : "ok");
  const word = resolved === "fail" ? "NO-GO" : resolved === "warn" ? "WATCH" : "CLEAR";
  return (
    <span className={`status ${resolved}`}>
      <Icon name={resolved === "ok" ? "flag" : "alert"} size={14} />
      {word}
    </span>
  );
}
