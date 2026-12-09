/**
 * V1 seams. These are named so a later version can plug them in
 * without changing the planner. Nothing in V1 calls them.
 */

/** Tesla Fleet API live state of charge. */
export interface LiveChargeSource {
  vehicleId: string;
  readSoc(): Promise<number>;
}

/** Grok voice check-in while the family is in the car. */
export interface VoiceCheckIn {
  speak(text: string): Promise<void>;
  listen(): Promise<string>;
}

/** Live traffic. V1 uses the stored best/likely/worst windows instead. */
export interface TrafficProvider {
  driveMinutes(legId: string, departAt: string): Promise<{ best: number; likely: number; worst: number }>;
}

/** Hourly family check-ins. */
export interface FamilyCheckInLog {
  record(at: string, note: string): Promise<void>;
}

/** Dog-activity credits earned on daylight field stops. */
export interface DogActivityCredits {
  credit(dayId: string, minutes: number): Promise<void>;
}

export const FUTURE_SEAMS = [
  "tesla-fleet-api",
  "grok-voice",
  "live-traffic",
  "family-check-ins",
  "dog-activity-credits",
] as const;
