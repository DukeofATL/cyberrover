import { APP_DEFAULTS, dayById, planTrip, withChoice, type ChoiceDayId, type Letter } from "../engine";

/**
 * Nate's rule (Dec 17 2026): on every night, A is the furthest hotel, B the middle one and C the shortest.
 * The plan keeps its own option keys (and his saved picks); only the letter shown changes.
 */
const cache = new Map<ChoiceDayId, Record<Letter, Letter>>();

function letterMap(day: ChoiceDayId): Record<Letter, Letter> {
  const hit = cache.get(day);
  if (hit) return hit;
  const ranked = (["A", "B", "C"] as const)
    .map((letter) => ({ letter, miles: dayById(planTrip(withChoice(APP_DEFAULTS, day, letter)), day).miles }))
    .sort((a, b) => b.miles - a.miles);
  const map = {} as Record<Letter, Letter>;
  ranked.forEach((r, i) => (map[r.letter] = (["A", "B", "C"] as const)[i]));
  cache.set(day, map);
  return map;
}

/** The letter shown for a night's option: A furthest, C shortest. */
export function shownLetter(day: ChoiceDayId, letter: Letter): Letter {
  return letterMap(day)[letter];
}

/** A night's options in the order they're shown: A (furthest) first. */
export function inShownOrder<T extends { letter: Letter }>(day: ChoiceDayId, rows: T[]): T[] {
  return [...rows].sort((a, b) => shownLetter(day, a.letter).localeCompare(shownLetter(day, b.letter)));
}

export function lettersInShownOrder(day: ChoiceDayId): Letter[] {
  return inShownOrder(day, (["A", "B", "C"] as const).map((letter) => ({ letter }))).map((r) => r.letter);
}
