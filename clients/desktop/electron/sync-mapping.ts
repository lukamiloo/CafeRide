// Pure mapping, validation, merge-decision, backoff and error-classification
// rules for cloud ride sync. No Electron, SQLite or Supabase imports so every
// rule is deterministic and unit-testable in Node.
//
// Cloud table: public.activities (supabase/migrations/0001_init.sql).
// Local table: SQLite activities (local-store.ts schema v2).
import {
  GEAR_HEX_COLOR_RE,
  GEAR_KINDS,
  GEAR_LIMITS,
  normalizeUuid,
  type ActivityUploadState,
  type GearKind,
  type LocalActivity,
  type LocalGear,
} from "./activity-contract";
import { normalizeAppearance, type RiderAppearance } from "./appearance-contract";
import {
  DEFAULT_PROFILE_FIELDS,
  normalizeProfileHandle,
  normalizeProfileUnits,
  normalizeProfileVisibility,
  type LocalProfile,
  type ProfileUnits,
  type ProfileVisibility,
} from "./profile-contract";

export const SYNC_PAGE_SIZE = 200;
// Gear lists are small (a rider keeps a handful of bikes/shoes); 500 cloud
// gear rows per pass is generous and still paged like activities.
export const SYNC_MAX_CLOUD_GEAR = 500;
// "Keep all ride summaries forever" — read up to 5,000 cloud summaries per
// pass (25 pages of 200); older cloud-only rows beyond that wait for a later
// pass or a future date-ranged incremental download.
export const SYNC_MAX_CLOUD_ACTIVITIES = 5000;
export const SYNC_MAX_UPLOAD_ATTEMPTS = 5;
export const SYNC_BACKOFF_BASE_MS = 15_000;
export const SYNC_BACKOFF_MAX_MS = 30 * 60_000;
export const SYNC_POLL_INTERVAL_MS = 5 * 60_000;
export const SYNC_FOCUS_THROTTLE_MS = 30_000;
export const SYNC_MAX_UPLOADS_PER_RUN = 100;

// Cloud column constraints (0001_init.sql) that are tighter than the local
// boundary limits, so the upload mapper clamps/truncates instead of letting a
// legitimate local ride be rejected by Postgres forever.
export const CLOUD_ACTIVITY_LIMITS = {
  durationS: 172_800,
  distanceM: 10_000_000,
  elevationGainM: 100_000,
  powerW: 5000,
  hrBpm: 300,
  cadenceRpm: 300,
  calories: 50_000,
  tssLoad: 5000,
  workoutIdChars: 128,
  workoutNameChars: 160,
  routeIdChars: 128,
  routeNameChars: 160,
} as const;

// public.activities has no speed columns. Non-null local speed columns ride
// along inside the extensible summary_json (as top-level keys) and are lifted
// back into the local columns on download, so a second device keeps them too.
export const SUMMARY_AVG_SPEED_KEY = "avgSpeedMps";
export const SUMMARY_MAX_SPEED_KEY = "maxSpeedMps";

// ---- Upload: local row -> cloud upsert row --------------------------------

export interface CloudActivityUpsertRow {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string;
  duration_s: number;
  distance_m: number;
  elevation_gain_m: number;
  avg_power_w: number | null;
  max_power_w: number | null;
  avg_hr_bpm: number | null;
  max_hr_bpm: number | null;
  avg_cadence_rpm: number | null;
  max_cadence_rpm: number | null;
  calories: number | null;
  tss_load: number | null;
  workout_id: string | null;
  workout_name: string | null;
  route_id: string | null;
  route_name: string | null;
  // Cloud gear id when the linked gear exists in the cloud for this rider,
  // otherwise null (the cloud trigger rejects gear ids the rider doesn't own).
  gear_id: string | null;
  source: "caferide";
  is_historic: boolean;
  summary_json: Record<string, unknown>;
  // Deliberately omitted: visibility (inherits profile default),
  // normalized_power_w (not recorded locally), created_at/updated_at (server).
}

export interface MapActivityOptions {
  // Gear ids that already exist in the cloud for this rider (uploaded or
  // downloaded in this pass). Only those are referenced by uploaded rides.
  syncedGearIds?: ReadonlySet<string>;
}

export type MapUploadResult =
  | { ok: true; row: CloudActivityUpsertRow }
  | { ok: false; reason: string };

function clampNumber(value: unknown, min: number, max: number, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clampRounded(value: unknown, min: number, max: number, digits: number, fallback = 0): number {
  return roundTo(clampNumber(value, min, max, fallback), digits);
}

function optionalRounded(
  value: unknown,
  min: number,
  max: number,
  digits: number,
): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return roundTo(clampNumber(value, min, max), digits);
}

function optionalInteger(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.round(clampNumber(value, min, max));
}

function truncateText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function cloneJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  try {
    const parsed: unknown = JSON.parse(JSON.stringify(value));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Non-serializable summaries upload as an empty object.
  }
  return {};
}

export function mapLocalActivityToCloud(
  activity: LocalActivity,
  userId: string,
  options: MapActivityOptions = {},
): MapUploadResult {
  const owner = normalizeUuid(userId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  const id = normalizeUuid(activity.id);
  if (!id) return { ok: false, reason: "invalid_id" };
  const startedMs = Date.parse(activity.startedAt);
  const endedMs = Date.parse(activity.endedAt);
  if (!Number.isFinite(startedMs) || !Number.isFinite(endedMs)) {
    return { ok: false, reason: "invalid_time" };
  }
  const ended = Math.max(startedMs, endedMs);

  const summary = cloneJsonObject(activity.summary);
  if (
    typeof activity.avgSpeedMps === "number" &&
    Number.isFinite(activity.avgSpeedMps) &&
    summary[SUMMARY_AVG_SPEED_KEY] === undefined
  ) {
    summary[SUMMARY_AVG_SPEED_KEY] = clampRounded(activity.avgSpeedMps, 0, 100, 4);
  }
  if (
    typeof activity.maxSpeedMps === "number" &&
    Number.isFinite(activity.maxSpeedMps) &&
    summary[SUMMARY_MAX_SPEED_KEY] === undefined
  ) {
    summary[SUMMARY_MAX_SPEED_KEY] = clampRounded(activity.maxSpeedMps, 0, 100, 4);
  }

  const row: CloudActivityUpsertRow = {
    id,
    user_id: owner,
    started_at: new Date(startedMs).toISOString(),
    ended_at: new Date(ended).toISOString(),
    duration_s: Math.round(clampNumber(activity.durationS, 0, CLOUD_ACTIVITY_LIMITS.durationS)),
    distance_m: clampRounded(activity.distanceM, 0, CLOUD_ACTIVITY_LIMITS.distanceM, 2),
    elevation_gain_m: clampRounded(
      activity.elevationGainM,
      0,
      CLOUD_ACTIVITY_LIMITS.elevationGainM,
      2,
    ),
    avg_power_w: optionalRounded(activity.avgPowerW, 0, CLOUD_ACTIVITY_LIMITS.powerW, 2),
    max_power_w: optionalRounded(activity.maxPowerW, 0, CLOUD_ACTIVITY_LIMITS.powerW, 2),
    avg_hr_bpm: optionalInteger(activity.avgHrBpm, 0, CLOUD_ACTIVITY_LIMITS.hrBpm),
    max_hr_bpm: optionalInteger(activity.maxHrBpm, 0, CLOUD_ACTIVITY_LIMITS.hrBpm),
    avg_cadence_rpm: optionalInteger(activity.avgCadenceRpm, 0, CLOUD_ACTIVITY_LIMITS.cadenceRpm),
    max_cadence_rpm: optionalInteger(activity.maxCadenceRpm, 0, CLOUD_ACTIVITY_LIMITS.cadenceRpm),
    calories: optionalRounded(activity.calories, 0, CLOUD_ACTIVITY_LIMITS.calories, 2),
    tss_load: optionalRounded(activity.tssLoad, 0, CLOUD_ACTIVITY_LIMITS.tssLoad, 2),
    workout_id: truncateText(activity.workoutId, CLOUD_ACTIVITY_LIMITS.workoutIdChars),
    workout_name: truncateText(activity.workoutName, CLOUD_ACTIVITY_LIMITS.workoutNameChars),
    route_id: truncateText(activity.routeId, CLOUD_ACTIVITY_LIMITS.routeIdChars),
    route_name: truncateText(activity.routeName, CLOUD_ACTIVITY_LIMITS.routeNameChars),
    gear_id: resolveSyncedGearId(activity.gearId, options.syncedGearIds),
    source: "caferide",
    is_historic: activity.isHistoric === true,
    summary_json: summary,
  };
  return { ok: true, row };
}

function resolveSyncedGearId(
  gearId: string | null,
  syncedGearIds: ReadonlySet<string> | undefined,
): string | null {
  const normalized = normalizeUuid(gearId);
  if (!normalized) return null;
  return syncedGearIds?.has(normalized) ? normalized : null;
}

// ---- Download: cloud row -> local merged activity --------------------------

export interface MappedCloudActivity {
  id: string;
  startedAt: string;
  endedAt: string;
  durationS: number;
  distanceM: number;
  elevationGainM: number;
  avgPowerW: number | null;
  maxPowerW: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  avgCadenceRpm: number | null;
  maxCadenceRpm: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  calories: number | null;
  tssLoad: number | null;
  workoutId: string | null;
  workoutName: string | null;
  routeId: string | null;
  routeName: string | null;
  gearId: string | null;
  isHistoric: boolean;
  summary: Record<string, unknown>;
  createdAt: string;
  cloudUpdatedAt: string;
}

export type MapCloudResult =
  | { ok: true; activity: MappedCloudActivity }
  | { ok: false; reason: string };

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cloudNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function cloudTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function cloudOptionalMetric(
  raw: Record<string, unknown>,
  key: string,
  max: number,
  digits: number,
  min = 0,
): number | null {
  const value = cloudNumber(raw[key]);
  if (value === null || value < min || value > max) return null;
  return roundTo(value, digits);
}

function cloudOptionalInteger(
  raw: Record<string, unknown>,
  key: string,
  max: number,
  min = 0,
): number | null {
  const value = cloudNumber(raw[key]);
  if (value === null || value < min || value > max) return null;
  return Math.round(value);
}

export function mapCloudActivityRow(
  raw: unknown,
  expectedUserId: string,
): MapCloudResult {
  const owner = normalizeUuid(expectedUserId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  const row = asRecord(raw);
  if (!row) return { ok: false, reason: "invalid_row" };

  const id = normalizeUuid(row.id);
  if (!id) return { ok: false, reason: "invalid_id" };
  const rowUserId = normalizeUuid(row.user_id);
  if (!rowUserId || rowUserId !== owner) return { ok: false, reason: "wrong_user" };

  const startedAt = cloudTimestamp(row.started_at);
  const rawEndedAt = cloudTimestamp(row.ended_at);
  if (!startedAt || !rawEndedAt) return { ok: false, reason: "invalid_time" };
  const endedAt =
    Date.parse(rawEndedAt) >= Date.parse(startedAt) ? rawEndedAt : startedAt;

  const cloudUpdatedAt = cloudTimestamp(row.updated_at);
  if (!cloudUpdatedAt) return { ok: false, reason: "invalid_updated_at" };
  const createdAt = cloudTimestamp(row.created_at) ?? cloudUpdatedAt;

  const summary = cloneJsonObject(row.summary_json);
  let avgSpeedMps = cloudOptionalMetric(summary, SUMMARY_AVG_SPEED_KEY, 100, 4);
  let maxSpeedMps = cloudOptionalMetric(summary, SUMMARY_MAX_SPEED_KEY, 100, 4);
  delete summary[SUMMARY_AVG_SPEED_KEY];
  delete summary[SUMMARY_MAX_SPEED_KEY];
  if (avgSpeedMps === null) {
    avgSpeedMps = cloudOptionalMetric(row, "avg_speed_mps", 100, 4);
  }
  if (maxSpeedMps === null) {
    maxSpeedMps = cloudOptionalMetric(row, "max_speed_mps", 100, 4);
  }

  // HR 0 is an absent reading locally; keep null instead of a fake zero.
  const avgHr = cloudOptionalInteger(row, "avg_hr_bpm", CLOUD_ACTIVITY_LIMITS.hrBpm, 1);
  const maxHr = cloudOptionalInteger(row, "max_hr_bpm", CLOUD_ACTIVITY_LIMITS.hrBpm, 1);

  const activity: MappedCloudActivity = {
    id,
    startedAt,
    endedAt,
    durationS: Math.round(
      clampNumber(cloudNumber(row.duration_s), 0, CLOUD_ACTIVITY_LIMITS.durationS),
    ),
    distanceM: clampRounded(
      cloudNumber(row.distance_m),
      0,
      CLOUD_ACTIVITY_LIMITS.distanceM,
      2,
    ),
    elevationGainM: clampRounded(
      cloudNumber(row.elevation_gain_m),
      0,
      CLOUD_ACTIVITY_LIMITS.elevationGainM,
      2,
    ),
    avgPowerW: cloudOptionalMetric(row, "avg_power_w", CLOUD_ACTIVITY_LIMITS.powerW, 2),
    maxPowerW: cloudOptionalMetric(row, "max_power_w", CLOUD_ACTIVITY_LIMITS.powerW, 2),
    avgHrBpm: avgHr,
    maxHrBpm: maxHr,
    avgCadenceRpm: cloudOptionalInteger(row, "avg_cadence_rpm", CLOUD_ACTIVITY_LIMITS.cadenceRpm),
    maxCadenceRpm: cloudOptionalInteger(row, "max_cadence_rpm", CLOUD_ACTIVITY_LIMITS.cadenceRpm),
    avgSpeedMps,
    maxSpeedMps,
    calories: cloudOptionalMetric(row, "calories", CLOUD_ACTIVITY_LIMITS.calories, 2),
    tssLoad: cloudOptionalMetric(row, "tss_load", CLOUD_ACTIVITY_LIMITS.tssLoad, 2),
    workoutId: truncateText(row.workout_id, CLOUD_ACTIVITY_LIMITS.workoutIdChars),
    workoutName: truncateText(row.workout_name, CLOUD_ACTIVITY_LIMITS.workoutNameChars),
    routeId: truncateText(row.route_id, CLOUD_ACTIVITY_LIMITS.routeIdChars),
    routeName: truncateText(row.route_name, CLOUD_ACTIVITY_LIMITS.routeNameChars),
    gearId: normalizeUuid(row.gear_id),
    isHistoric: row.is_historic === true,
    summary,
    createdAt,
    cloudUpdatedAt,
  };
  return { ok: true, activity };
}

// ---- Merge decision ---------------------------------------------------------

export interface LocalMergeState {
  userId: string | null;
  uploadState: ActivityUploadState;
  deletedAt: string | null;
  cloudUpdatedAt: string | null;
}

export type MergeDecision =
  | { action: "insert" }
  | { action: "update" }
  | { action: "noop"; reason: "same_version" | "cloud_older" }
  | {
      action: "skip";
      reason:
        | "other_owner"
        | "unowned_local"
        | "deleted_locally"
        | "local_only"
        | "local_unsynced";
    };

// Deterministic merge rules for one cloud row (already filtered to the active
// user's id) against the local row with the same UUID:
//   * no local row                  -> insert as synced cloud copy
//   * local soft-deleted            -> skip (local tombstone wins)
//   * local owned by another rider  -> skip (never steal/leak)
//   * local unowned (guest)         -> skip (claim happens before sync)
//   * local upload_state = local    -> skip (deliberately local-only)
//   * local pending/failed (dirty)  -> skip (never clobber unsynced local work)
//   * local synced                  -> update only when the cloud row is newer
export function decideActivityMerge(
  local: LocalMergeState | null,
  incoming: { cloudUpdatedAt: string },
  expectedUserId: string,
): MergeDecision {
  if (!local) return { action: "insert" };
  if (local.deletedAt !== null) return { action: "skip", reason: "deleted_locally" };
  if (local.userId === null) return { action: "skip", reason: "unowned_local" };
  if (local.userId !== expectedUserId) return { action: "skip", reason: "other_owner" };
  if (local.uploadState === "local") return { action: "skip", reason: "local_only" };
  if (local.uploadState === "pending" || local.uploadState === "failed") {
    return { action: "skip", reason: "local_unsynced" };
  }
  if (local.cloudUpdatedAt === null) return { action: "update" };
  const localMs = Date.parse(local.cloudUpdatedAt);
  const incomingMs = Date.parse(incoming.cloudUpdatedAt);
  if (!Number.isFinite(localMs)) return { action: "update" };
  if (!Number.isFinite(incomingMs)) return { action: "noop", reason: "same_version" };
  if (incomingMs > localMs) return { action: "update" };
  if (incomingMs < localMs) return { action: "noop", reason: "cloud_older" };
  return { action: "noop", reason: "same_version" };
}

// ---- Gear: upload local row -> cloud upsert row -----------------------------
//
// Cloud table: public.gear (0001_init.sql). Constraints mirrored here:
//   name 1..80 trimmed, kind bike|shoes|trainer|other, brand/model <= 60,
//   color #RRGGBB, retired gear cannot be default, mileage_m numeric(12,1) >= 0,
//   single default per rider (unique partial index).
// `is_default` is ALWAYS uploaded as false and the default is applied through
// the `set_default_gear` RPC after the row exists, so an upsert can never trip
// the one-default-per-user unique index.

export const GEAR_MILEAGE_MAX_M = 9_999_999_999.9;

export interface CloudGearUpsertRow {
  id: string;
  user_id: string;
  name: string;
  kind: GearKind;
  brand: string | null;
  model: string | null;
  color: string | null;
  is_default: boolean;
  retired_at: string | null;
  mileage_m: number;
  appearance: Record<string, unknown>;
  // Deliberately omitted: created_at/updated_at (server-managed).
}

export type MapGearUploadResult =
  | { ok: true; row: CloudGearUpsertRow }
  | { ok: false; reason: string };

export function mapLocalGearToCloud(gear: LocalGear, userId: string): MapGearUploadResult {
  const owner = normalizeUuid(userId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  const id = normalizeUuid(gear.id);
  if (!id) return { ok: false, reason: "invalid_id" };
  const name = truncateText(gear.name, GEAR_LIMITS.nameChars);
  if (name === null) return { ok: false, reason: "invalid_name" };
  const kind = (GEAR_KINDS as readonly string[]).includes(gear.kind) ? gear.kind : "bike";
  const color =
    typeof gear.color === "string" && GEAR_HEX_COLOR_RE.test(gear.color.trim())
      ? gear.color.trim().toLowerCase()
      : null;
  const retiredAt = gear.retiredAt === null ? null : cloudTimestamp(gear.retiredAt);
  const row: CloudGearUpsertRow = {
    id,
    user_id: owner,
    name,
    kind,
    brand: truncateText(gear.brand, GEAR_LIMITS.brandChars),
    model: truncateText(gear.model, GEAR_LIMITS.modelChars),
    color,
    is_default: false,
    retired_at: retiredAt,
    mileage_m: clampRounded(gear.totalMileageM, 0, GEAR_MILEAGE_MAX_M, 1),
    appearance: cloneJsonObject(gear.appearance),
  };
  return { ok: true, row };
}

// ---- Gear: cloud row -> local merged gear ----------------------------------

export interface MappedCloudGear {
  id: string;
  name: string;
  kind: GearKind;
  brand: string | null;
  model: string | null;
  color: string | null;
  isDefault: boolean;
  retiredAt: string | null;
  mileageM: number;
  appearance: Record<string, unknown>;
  createdAt: string;
  cloudUpdatedAt: string;
}

export type MapCloudGearResult =
  | { ok: true; gear: MappedCloudGear }
  | { ok: false; reason: string };

export function mapCloudGearRow(raw: unknown, expectedUserId: string): MapCloudGearResult {
  const owner = normalizeUuid(expectedUserId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  const row = asRecord(raw);
  if (!row) return { ok: false, reason: "invalid_row" };
  const id = normalizeUuid(row.id);
  if (!id) return { ok: false, reason: "invalid_id" };
  const rowUserId = normalizeUuid(row.user_id);
  if (!rowUserId || rowUserId !== owner) return { ok: false, reason: "wrong_user" };

  const name = truncateText(row.name, GEAR_LIMITS.nameChars);
  if (name === null) return { ok: false, reason: "invalid_name" };
  const cloudUpdatedAt = cloudTimestamp(row.updated_at);
  if (!cloudUpdatedAt) return { ok: false, reason: "invalid_updated_at" };
  const createdAt = cloudTimestamp(row.created_at) ?? cloudUpdatedAt;
  const retiredAt = row.retired_at === null || row.retired_at === undefined
    ? null
    : cloudTimestamp(row.retired_at);
  const kind = (GEAR_KINDS as readonly string[]).includes(asStringKind(row.kind))
    ? (row.kind as GearKind)
    : "bike";
  const rawColor = typeof row.color === "string" ? row.color.trim() : "";
  const color = GEAR_HEX_COLOR_RE.test(rawColor) ? rawColor.toLowerCase() : null;

  const gear: MappedCloudGear = {
    id,
    name,
    kind,
    brand: truncateText(row.brand, GEAR_LIMITS.brandChars),
    model: truncateText(row.model, GEAR_LIMITS.modelChars),
    color,
    // Cloud enforces retired-not-default; defensively never mark retired gear default.
    isDefault: row.is_default === true && retiredAt === null,
    retiredAt,
    mileageM: clampRounded(cloudNumber(row.mileage_m), 0, GEAR_MILEAGE_MAX_M, 1),
    appearance: cloneJsonObject(row.appearance),
    createdAt,
    cloudUpdatedAt,
  };
  return { ok: true, gear };
}

function asStringKind(value: unknown): string {
  return typeof value === "string" ? value : "";
}

// ---- Gear merge decision ----------------------------------------------------

export interface GearMergeState {
  userId: string | null;
  uploadState: ActivityUploadState;
  deletedAt: string | null;
  cloudUpdatedAt: string | null;
}

export type GearMergeDecision =
  | { action: "insert" }
  | { action: "update" }
  | { action: "noop"; reason: "same_version" | "cloud_older" }
  | {
      action: "skip";
      reason:
        | "deleted_locally"
        | "unowned_local"
        | "other_owner"
        | "local_only"
        | "local_unsynced";
    };

// Same deterministic rules as rides: never clobber dirty local gear (pending/
// failed/local-only), never steal another owner's row, local delete tombstones
// win, and synced rows update only when the cloud revision is newer.
export function decideGearMerge(
  local: GearMergeState | null,
  incoming: { cloudUpdatedAt: string },
  expectedUserId: string,
): GearMergeDecision {
  if (!local) return { action: "insert" };
  if (local.deletedAt !== null) return { action: "skip", reason: "deleted_locally" };
  if (local.userId === null) return { action: "skip", reason: "unowned_local" };
  if (local.userId !== expectedUserId) return { action: "skip", reason: "other_owner" };
  if (local.uploadState === "local") return { action: "skip", reason: "local_only" };
  if (local.uploadState === "pending" || local.uploadState === "failed") {
    return { action: "skip", reason: "local_unsynced" };
  }
  if (local.cloudUpdatedAt === null) return { action: "update" };
  const localMs = Date.parse(local.cloudUpdatedAt);
  const incomingMs = Date.parse(incoming.cloudUpdatedAt);
  if (!Number.isFinite(localMs)) return { action: "update" };
  if (!Number.isFinite(incomingMs)) return { action: "noop", reason: "same_version" };
  if (incomingMs > localMs) return { action: "update" };
  if (incomingMs < localMs) return { action: "noop", reason: "cloud_older" };
  return { action: "noop", reason: "same_version" };
}

// ---- Rider profile: upload local row -> cloud update patch ------------------
//
// Cloud table: public.profiles (0001_init.sql). The row is auto-created by the
// auth.users trigger, so sync uses an owner-scoped UPDATE (RLS owner update
// policy) instead of an insert. `handle` is included only when the local row
// already has a valid handle (downloaded/auth-hydrated); otherwise the column
// is omitted so the server's generated handle is never overwritten with null.
export const CLOUD_PROFILE_LIMITS = {
  displayNameChars: 60,
  avatarKeyChars: 512,
} as const;

export interface CloudProfileUpdateRow {
  display_name: string;
  handle?: string;
  weight_kg: number;
  ftp_w: number;
  units: ProfileUnits;
  visibility: ProfileVisibility;
  leaderboard_opt_out: boolean;
  appearance: RiderAppearance;
  // Deliberately omitted: id/user_id (owner filter), avatar/region/height/
  // birth_year/max_hr (not editable yet), created_at/updated_at (server).
}

export type MapProfileUploadResult =
  | { ok: true; row: CloudProfileUpdateRow }
  | { ok: false; reason: string };

export function mapLocalProfileToCloud(
  profile: LocalProfile,
  userId: string,
): MapProfileUploadResult {
  const owner = normalizeUuid(userId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  if (profile.userId !== null && profile.userId !== owner) {
    return { ok: false, reason: "wrong_user" };
  }
  const displayName =
    typeof profile.displayName === "string"
      ? profile.displayName
          .replace(/[\u0000-\u001f\u007f]+/g, " ")
          .slice(0, CLOUD_PROFILE_LIMITS.displayNameChars)
      : "";
  const handle = normalizeProfileHandle(profile.handle);
  const row: CloudProfileUpdateRow = {
    display_name: displayName,
    weight_kg: clampRounded(
      profile.weightKg,
      30,
      250,
      1,
      DEFAULT_PROFILE_FIELDS.weightKg,
    ),
    ftp_w: Math.round(
      clampNumber(profile.ftpW, 50, 600, DEFAULT_PROFILE_FIELDS.ftpW),
    ),
    units: normalizeProfileUnits(profile.units) ?? DEFAULT_PROFILE_FIELDS.units,
    visibility:
      normalizeProfileVisibility(profile.visibility) ?? DEFAULT_PROFILE_FIELDS.visibility,
    leaderboard_opt_out: profile.leaderboardOptOut === true,
    appearance: normalizeAppearance(profile.appearance),
  };
  if (handle !== null) row.handle = handle;
  return { ok: true, row };
}

// Local profile limits are tighter (and match preferences) than the cloud
// check ranges, so clamp to the local bounds before uploading.
function clampProfileWeight(value: unknown): number {
  const number = cloudNumber(value);
  if (number === null) return DEFAULT_PROFILE_FIELDS.weightKg;
  const clamped = Math.min(250, Math.max(30, number));
  return roundTo(clamped, 1);
}

function clampProfileFtp(value: unknown): number {
  const number = cloudNumber(value);
  if (number === null) return DEFAULT_PROFILE_FIELDS.ftpW;
  const clamped = Math.min(600, Math.max(50, number));
  return Math.round(clamped);
}

// ---- Rider profile: cloud row -> local merged profile ----------------------

export interface MappedCloudProfile {
  handle: string | null;
  displayName: string;
  avatarKey: string | null;
  weightKg: number;
  ftpW: number;
  units: ProfileUnits;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
  appearance: RiderAppearance;
  createdAt: string;
  cloudUpdatedAt: string;
}

export type MapCloudProfileResult =
  | { ok: true; profile: MappedCloudProfile }
  | { ok: false; reason: string };

export function mapCloudProfileRow(
  raw: unknown,
  expectedUserId: string,
): MapCloudProfileResult {
  const owner = normalizeUuid(expectedUserId);
  if (!owner) return { ok: false, reason: "invalid_user" };
  const row = asRecord(raw);
  if (!row) return { ok: false, reason: "invalid_row" };
  const id = normalizeUuid(row.id);
  if (!id) return { ok: false, reason: "invalid_id" };
  if (id !== owner) return { ok: false, reason: "wrong_user" };
  const cloudUpdatedAt = cloudTimestamp(row.updated_at);
  if (!cloudUpdatedAt) return { ok: false, reason: "invalid_updated_at" };
  const createdAt = cloudTimestamp(row.created_at) ?? cloudUpdatedAt;

  const rawDisplayName = typeof row.display_name === "string" ? row.display_name : "";
  const displayName = rawDisplayName
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .slice(0, CLOUD_PROFILE_LIMITS.displayNameChars);
  const rawAvatar = typeof row.avatar_key === "string" ? row.avatar_key.trim() : "";
  const avatarKey =
    rawAvatar.length > 0 && rawAvatar.length <= CLOUD_PROFILE_LIMITS.avatarKeyChars
      ? rawAvatar
      : null;

  const profile: MappedCloudProfile = {
    handle: normalizeProfileHandle(row.handle),
    displayName,
    avatarKey,
    weightKg: clampProfileWeight(row.weight_kg),
    ftpW: clampProfileFtp(row.ftp_w),
    units: normalizeProfileUnits(row.units) ?? DEFAULT_PROFILE_FIELDS.units,
    visibility:
      normalizeProfileVisibility(row.visibility) ?? DEFAULT_PROFILE_FIELDS.visibility,
    leaderboardOptOut: row.leaderboard_opt_out === true,
    appearance: normalizeAppearance(row.appearance),
    createdAt,
    cloudUpdatedAt,
  };
  return { ok: true, profile };
}

// ---- Rider profile merge decision ------------------------------------------

export interface ProfileMergeState {
  userId: string | null;
  uploadState: ActivityUploadState;
  cloudUpdatedAt: string | null;
}

export type ProfileMergeDecision =
  | { action: "insert" }
  | { action: "update" }
  | { action: "noop"; reason: "same_version" | "cloud_older" }
  | {
      action: "skip";
      reason: "unowned_local" | "other_owner" | "local_only" | "local_unsynced";
    };

// Last-write-wins by server updated_at, with dirty local edits always winning
// until they upload: pending/failed/local-only rows are never clobbered, and
// a synced row updates only when the cloud revision is newer (or its local
// cloud revision is unknown/invalid).
export function decideProfileMerge(
  local: ProfileMergeState | null,
  incoming: { cloudUpdatedAt: string },
  expectedUserId: string,
): ProfileMergeDecision {
  if (!local) return { action: "insert" };
  if (local.userId === null) return { action: "skip", reason: "unowned_local" };
  if (local.userId !== expectedUserId) return { action: "skip", reason: "other_owner" };
  if (local.uploadState === "local") return { action: "skip", reason: "local_only" };
  if (local.uploadState === "pending" || local.uploadState === "failed") {
    return { action: "skip", reason: "local_unsynced" };
  }
  if (local.cloudUpdatedAt === null) return { action: "update" };
  const localMs = Date.parse(local.cloudUpdatedAt);
  const incomingMs = Date.parse(incoming.cloudUpdatedAt);
  if (!Number.isFinite(localMs)) return { action: "update" };
  if (!Number.isFinite(incomingMs)) return { action: "noop", reason: "same_version" };
  if (incomingMs > localMs) return { action: "update" };
  if (incomingMs < localMs) return { action: "noop", reason: "cloud_older" };
  return { action: "noop", reason: "same_version" };
}

// ---- Retry backoff ----------------------------------------------------------

export function computeBackoffMs(
  attempts: number,
  baseMs: number = SYNC_BACKOFF_BASE_MS,
  maxMs: number = SYNC_BACKOFF_MAX_MS,
): number {
  const n = Math.max(1, Math.floor(Number.isFinite(attempts) ? attempts : 1));
  const delay = baseMs * 2 ** (n - 1);
  if (!Number.isFinite(delay)) return maxMs;
  return Math.min(maxMs, Math.max(0, delay));
}

// ---- Error classification ---------------------------------------------------

export type SyncErrorKind = "transient" | "permanent";
export type SyncErrorTag =
  | "network"
  | "timeout"
  | "rate_limited"
  | "server_error"
  | "unauthorized"
  | "forbidden"
  | "conflict"
  | "rejected"
  | "unknown";

export interface SyncErrorInfo {
  kind: SyncErrorKind;
  // Short, PII/secret-free code safe to store in sync_queue.last_error / logs.
  tag: SyncErrorTag;
}

const TRANSIENT_PG_CODES = new Set([
  "40001",
  "40P01",
  "53300",
  "57P01",
  "57P02",
  "57P03",
  "08000",
  "08001",
  "08003",
  "08004",
  "08006",
  "57014",
]);

const TRANSIENT_POSTGREST_CODES = new Set([
  "PGRST000",
  "PGRST001",
  "PGRST002",
  "PGRST003",
  "PGRST301",
]);

// Classifies Supabase/PostgREST/network errors without ever copying raw server
// messages into local state: only a short tag is returned.
export function classifySyncError(error: unknown): SyncErrorInfo {
  const record = asRecord(error);
  const statusRaw = record ? (record.status ?? record.statusCode) : undefined;
  const status =
    typeof statusRaw === "number" && Number.isFinite(statusRaw) ? statusRaw : null;
  const code =
    record && typeof record.code === "string" ? record.code.trim() : "";
  const name = record && typeof record.name === "string" ? record.name : "";
  const message = record && typeof record.message === "string" ? record.message : "";

  if (status !== null) {
    if (status === 429) return { kind: "transient", tag: "rate_limited" };
    if (status === 408) return { kind: "transient", tag: "timeout" };
    if (status >= 500) return { kind: "transient", tag: "server_error" };
    if (status === 401) return { kind: "transient", tag: "unauthorized" };
    if (status === 403) return { kind: "permanent", tag: "forbidden" };
    if (status === 409) return { kind: "permanent", tag: "conflict" };
    if (status >= 400) return { kind: "permanent", tag: "rejected" };
  }
  if (code === "57014") return { kind: "transient", tag: "timeout" };
  if (TRANSIENT_PG_CODES.has(code) || TRANSIENT_POSTGREST_CODES.has(code)) {
    return {
      kind: "transient",
      tag: code === "PGRST301" ? "unauthorized" : "server_error",
    };
  }
  if (code === "42501") return { kind: "permanent", tag: "forbidden" };
  if (code === "23505") return { kind: "permanent", tag: "conflict" };
  if (/^(22|23)/.test(code)) return { kind: "permanent", tag: "rejected" };
  if (name === "AbortError" || name === "TimeoutError") {
    return { kind: "transient", tag: "timeout" };
  }
  if (/timeout|timed out/i.test(message)) return { kind: "transient", tag: "timeout" };
  if (
    name === "TypeError" ||
    /failed to fetch|fetch failed|network|econn|enotfound|econnrefused|econnreset|socket|load failed/i.test(
      message,
    )
  ) {
    return { kind: "transient", tag: "network" };
  }
  if (error instanceof Error && code === "") {
    // Unknown thrown Error without a status/code: treat as transient network-
    // shaped only when its name says so; everything else is a permanent reject.
    return { kind: "permanent", tag: "unknown" };
  }
  return { kind: "permanent", tag: "unknown" };
}
