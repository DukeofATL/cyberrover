import placesJson from "../data/places.json";

/** One vetted place near a stop. */
export interface Place {
  name: string;
  address?: string;
  lat?: number;
  lon?: number;
  miles?: number;
  minutes?: number;
  hours?: string;
  dish?: string;
  verified?: boolean;
  source?: string;
  note?: string;
}

export interface AnchorPlaces {
  field?: Place[];
  food?: Place[];
  coffee?: Place[];
  sameAs?: string;
}

const anchors = (placesJson as { anchors: Record<string, AnchorPlaces> }).anchors;

/** Places for an anchor (a hotel, the Florence stop, a charger), following `sameAs` links. */
export function placesFor(anchorId: string | null | undefined): AnchorPlaces {
  let id = anchorId ?? "";
  for (let hops = 0; hops < 3; hops += 1) {
    const entry = anchors[id];
    if (!entry) return {};
    if (!entry.sameAs) return entry;
    id = entry.sameAs;
  }
  return {};
}

export function hasField(anchorId: string | null | undefined): boolean {
  return (placesFor(anchorId).field ?? []).length > 0;
}
