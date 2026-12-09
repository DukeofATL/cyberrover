import { SHORT_PLACE, type ChoiceDayId, type Letter } from "../engine";
import type { DecisionDeadline, DeadlineKind } from "../conditions/decisions";

export interface DeadlineText {
  title: string;
  detail: string;
}

/** Older saved data has no kind, so read it from the old reason text. */
export function deadlineKind(d: Pick<DecisionDeadline, "kind" | "reason">): DeadlineKind {
  if (d.kind) return d.kind;
  if (/is the last place/.test(d.reason)) return "pass";
  if (/share the road until/.test(d.reason)) return "split";
  return "depart";
}

/**
 * Plain words for a choice deadline, or null when it isn't a choice Kat still has:
 * a "last call to stop at X" means nothing when X is already the pick.
 */
export function deadlineText(d: DecisionDeadline, picked: Letter | undefined): DeadlineText | null {
  const place = (letter: Letter) => SHORT_PLACE[d.dayId as ChoiceDayId]?.[letter] ?? letter;
  const kind = deadlineKind(d);
  if (kind === "pass") {
    if (picked === d.letter) return null;
    return {
      title: `Last call to stop at ${place(d.letter)} instead: ${d.clock}`,
      detail: `You pass ${d.name} around then. After that, stopping there means doubling back.`,
    };
  }
  const pair = `${place("B")} (B) or ${place("C")} (C)`;
  if (kind === "split") {
    return {
      title: `Choose ${pair} by ${d.clock}`,
      detail: /^the split/.test(d.name)
        ? "Both use the same road until about then, then they part."
        : `Both use the same road until ${d.name}, then they part.`,
    };
  }
  return {
    title: `Choose ${pair} before you leave at ${d.clock}`,
    detail: `They split at ${d.name}.`,
  };
}
