// Local-only device preference for what happens after a ride is saved while a
// Strava connection is active. Stored in UserPreferences on this computer; it
// is not synced with a CafeRide account (cloud/link schema and IPC unchanged).

export type StravaPromptMode = "ask" | "auto" | "skip";

export const STRAVA_PROMPT_MODE_DEFAULT: StravaPromptMode = "ask";

export const STRAVA_PROMPT_MODE_OPTIONS: readonly {
  id: StravaPromptMode;
  label: string;
}[] = [
  { id: "ask", label: "Ask after each ride" },
  { id: "auto", label: "Always upload saved rides" },
  { id: "skip", label: "Always skip" },
];

export function isStravaPromptMode(value: unknown): value is StravaPromptMode {
  return value === "ask" || value === "auto" || value === "skip";
}

// Strict string enum: unknown, legacy or malformed values fall back to ask.
export function normalizeStravaPromptMode(value: unknown): StravaPromptMode {
  return isStravaPromptMode(value) ? value : STRAVA_PROMPT_MODE_DEFAULT;
}
