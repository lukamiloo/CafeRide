// Pure Friends / leaderboards / privacy view-model helpers: labels, handle
// validation, unit-aware leaderboard values, privacy copy and relative cache
// times. No DOM, no bridge and no clock access.
import {
  normalizeFriendHandleInput,
  type LeaderboardInput,
  type LeaderboardMetric,
  type LeaderboardPeriod,
  type SocialError,
} from "../../../../desktop/electron/social-contract";
import type { ProfileVisibility } from "../../../../desktop/electron/profile-contract";
import type { Units } from "../../app/preferences";
import {
  formatDistance,
  formatElevationGain,
  formatTotalDuration,
} from "../bike-locker/history-model";

export interface LeaderboardMetricOption {
  id: LeaderboardMetric;
  label: string;
  shortLabel: string;
}

export const LEADERBOARD_METRIC_OPTIONS: readonly LeaderboardMetricOption[] = [
  { id: "distance_m", label: "Distance", shortLabel: "Distance" },
  { id: "duration_s", label: "Time", shortLabel: "Time" },
  { id: "elevation_gain_m", label: "Elevation", shortLabel: "Elevation" },
  { id: "tss_load", label: "Training load", shortLabel: "Load" },
  { id: "rides", label: "Rides", shortLabel: "Rides" },
];

export interface LeaderboardPeriodOption {
  id: LeaderboardPeriod;
  label: string;
}

export const LEADERBOARD_PERIOD_OPTIONS: readonly LeaderboardPeriodOption[] = [
  { id: "weekly", label: "Weekly" },
  { id: "monthly", label: "Monthly" },
  { id: "all_time", label: "All-time" },
];

export interface VisibilityOption {
  id: ProfileVisibility;
  label: string;
  description: string;
}

export const VISIBILITY_OPTIONS: readonly VisibilityOption[] = [
  {
    id: "friends",
    label: "Friends",
    description:
      "Accepted friends can see your profile and rides unless a ride is set to private.",
  },
  {
    id: "private",
    label: "Private",
    description:
      "Only you can see your profile and rides. Friends can't find you on leaderboards.",
  },
  {
    id: "public",
    label: "Public",
    description:
      "Any signed-in CafeRide rider can see your profile and rides. Leaderboards stay friends-only.",
  },
];

export const FRIENDS_UNAVAILABLE_NO_BRIDGE =
  "Friends and leaderboards are available in the desktop app when it's connected to an account server.";
export const FRIENDS_UNAVAILABLE_NOT_CONFIGURED =
  "This build isn't connected to a CafeRide account server, so friends and leaderboards are turned off. Everything in Bike Locker still works locally.";
export const FRIENDS_UNAVAILABLE_DISABLED =
  "Friends and leaderboards are turned off in this build. Everything in Bike Locker still works locally.";
export const FRIENDS_SIGNED_OUT_COPY =
  "Sign in to send friend requests, share rides with accepted friends and join friends-only leaderboards.";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function normalizeFriendHandle(value: string): { ok: true; handle: string } | { ok: false; error: string } {
  const normalized = normalizeFriendHandleInput(value);
  if (!normalized.ok) return { ok: false, error: normalized.error };
  return { ok: true, handle: normalized.value };
}

export function friendInitials(displayName: string, handle: string): string {
  const clean = displayName.replace(/[\r\n]+/g, " ").trim();
  const source = clean.length > 0 ? clean : handle;
  const words = source.split(/\s+/).filter((word) => word.length > 0);
  if (words.length >= 2) {
    return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  }
  return (words[0] ?? "?").slice(0, 2).toUpperCase();
}

export function friendHandle(handle: string): string {
  return `@${handle.replace(/^@+/, "")}`;
}

export function friendSinceLabel(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  return `Friends since ${MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;
}

export function leaderboardMetricLabel(metric: LeaderboardMetric): string {
  return LEADERBOARD_METRIC_OPTIONS.find((option) => option.id === metric)?.label ?? "Distance";
}

export function leaderboardPeriodLabel(period: LeaderboardPeriod): string {
  return LEADERBOARD_PERIOD_OPTIONS.find((option) => option.id === period)?.label ?? "Weekly";
}

// Unit-aware leaderboard cell value. The cloud RPC returns raw SI-ish values:
// metres, seconds, metres of climbing, TSS and a count of rides.
export function formatLeaderboardValue(
  metric: LeaderboardMetric,
  value: number,
  units: Units,
): string {
  const safe = typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
  switch (metric) {
    case "distance_m":
      return formatDistance(safe, units, 1);
    case "duration_s":
      return formatTotalDuration(safe);
    case "elevation_gain_m":
      return formatElevationGain(safe, units, 0);
    case "tss_load": {
      const rounded = Math.round(safe).toLocaleString("en-US");
      return `${rounded} TSS`;
    }
    case "rides": {
      const count = Math.max(0, Math.round(safe));
      return `${count} ${count === 1 ? "ride" : "rides"}`;
    }
    default:
      return "—";
  }
}

export function leaderboardRankLabel(rank: number): string {
  const safe = Number.isFinite(rank) ? Math.max(0, Math.floor(rank)) : 0;
  return `#${safe}`;
}

export function visibilityLabel(visibility: ProfileVisibility): string {
  if (visibility === "private") return "Private";
  if (visibility === "public") return "Public";
  return "Friends";
}

export function visibilityDescription(visibility: ProfileVisibility): string {
  return (
    VISIBILITY_OPTIONS.find((option) => option.id === visibility)?.description ??
    VISIBILITY_OPTIONS[0]!.description
  );
}

export function privacyVisibilityLabel(visibility: ProfileVisibility): string {
  return visibility === "private"
    ? "Private · only you"
    : visibility === "public"
      ? "Public · any signed-in rider"
      : "Friends · accepted friends";
}

// Short warning shown above the leaderboard when the rider's own privacy
// settings hide them from friends' boards. Server RPCs enforce this too.
export function leaderboardPrivacyNotice(input: {
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
}): string | null {
  if (input.leaderboardOptOut && input.visibility === "private") {
    return "You're opted out and your profile is private, so you're hidden from every friends leaderboard.";
  }
  if (input.leaderboardOptOut) {
    return "You're opted out of leaderboards, so friends can't see you on their boards.";
  }
  if (input.visibility === "private") {
    return "Your profile is private, so friends can't see you on leaderboards.";
  }
  return null;
}

export function emptyLeaderboardCopy(input: {
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
}): { title: string; body: string } {
  if (input.leaderboardOptOut || input.visibility === "private") {
    return {
      title: "No one on this leaderboard yet",
      body: input.leaderboardOptOut
        ? "You're opted out of leaderboards. Turn leaderboard participation on in Privacy to join friends, or add a friend who shares their rides."
        : "Your profile is private, so you're hidden from leaderboards. Set visibility to Friends or Public in Privacy to join.",
    };
  }
  return {
    title: "No one on this leaderboard yet",
    body: "Add a friend who shares their rides and hasn't opted out of leaderboards, then check back after their next ride.",
  };
}

export function socialUpdatedLabel(iso: string | null, nowMs: number, prefix = "Updated"): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diff = Math.max(0, nowMs - ms);
  if (diff < 60_000) return `${prefix} just now`;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${prefix} ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${prefix} ${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${prefix} ${days === 1 ? "1 day ago" : `${days} days ago`}`;
}

export function socialErrorMessage(
  error: SocialError | null | undefined,
  fallback = "Something went wrong. Try again.",
): string {
  const message = error && typeof error.message === "string" ? error.message.trim() : "";
  return message.length > 0 ? message : fallback;
}

export function leaderboardInput(
  metric: LeaderboardMetric,
  period: LeaderboardPeriod,
): LeaderboardInput {
  return { metric, period };
}
