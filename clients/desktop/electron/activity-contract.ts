// Shared ride-summary / local activity contract: channel names, typed IPC
// payloads, boundary validators and JSON sanitizers. Pure TypeScript with zero
// runtime imports so the Electron main process, sandbox-safe preload type
// imports and the Vite-bundled renderer can all share one contract.
//
// Stored metrics are nullable on purpose: when a sensor is absent the summary
// keeps `null` instead of pretending it read zero.

export const ACTIVITY_CHANNELS = {
  record: "activities:record",
  list: "activities:list",
  get: "activities:get",
  stats: "activities:stats",
} as const;

export type ActivityChannel = (typeof ACTIVITY_CHANNELS)[keyof typeof ACTIVITY_CHANNELS];

export type ActivityUploadState = "local" | "pending" | "synced" | "failed";
export type ActivityOrigin = "local" | "cloud";
export type RideKind = "workout" | "free-ride";
export type ActivitySource = "caferide";
export type GearKind = "bike" | "shoes" | "trainer" | "other";
export type SyncOperation = "upsert" | "delete";

export const ACTIVITY_SOURCE: ActivitySource = "caferide";
export const DEFAULT_UPLOAD_STATE: ActivityUploadState = "pending";
export const GEAR_KINDS: readonly GearKind[] = ["bike", "shoes", "trainer", "other"];
export const ACTIVITY_LIST_DEFAULT_LIMIT = 50;
export const ACTIVITY_LIST_MAX_LIMIT = 200;

// Generous plausibility bounds for client-produced game data. Anything outside
// is rejected at the main-process boundary instead of being persisted.
export const ACTIVITY_LIMITS = {
  durationS: 7 * 24 * 60 * 60,
  distanceM: 10_000_000,
  elevationGainM: 100_000,
  powerW: 10_000,
  hrBpm: 300,
  cadenceRpm: 500,
  speedMps: 100,
  calories: 100_000,
  tssLoad: 10_000,
  summaryJsonChars: 16_384,
  appearanceJsonChars: 8_192,
} as const;

// What the renderer produces / sends to main when a ride finishes. Server-
// managed columns (user_id, source, is_historic, upload_state, timestamps)
// never travel from the renderer.
export interface ActivitySummaryInput {
  id: string;
  startedAt: string;
  endedAt: string;
  durationS: number;
  distanceM: number;
  elevationGainM: number;
  avgPowerW?: number | null;
  maxPowerW?: number | null;
  avgHrBpm?: number | null;
  maxHrBpm?: number | null;
  avgCadenceRpm?: number | null;
  maxCadenceRpm?: number | null;
  avgSpeedMps?: number | null;
  maxSpeedMps?: number | null;
  calories?: number | null;
  tssLoad?: number | null;
  workoutId?: string | null;
  workoutName?: string | null;
  routeId?: string | null;
  routeName?: string | null;
  gearId?: string | null;
  summary?: Record<string, unknown>;
}

// A persisted activity row as returned over IPC / read from local SQLite.
export interface LocalActivity {
  id: string;
  userId: string | null;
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
  source: ActivitySource;
  isHistoric: boolean;
  summary: Record<string, unknown>;
  uploadState: ActivityUploadState;
  // `local` = recorded on this device; `cloud` = downloaded cache copy.
  origin: ActivityOrigin;
  // Server `updated_at` at the last successful upload/download (ISO) or null.
  cloudUpdatedAt: string | null;
  // Last local sync timestamp (ISO) or null.
  syncedAt: string | null;
  // When an unowned guest ride was claimed by an account (ISO) or null.
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface ActivityListQuery {
  limit?: number;
  offset?: number;
}

export interface NormalizedActivityListQuery {
  limit: number;
  offset: number;
}

export interface ActivityStats {
  activityCount: number;
  totalDurationS: number;
  totalDistanceM: number;
  totalElevationGainM: number;
  // Duration-weighted mean of per-ride averages; null when no ride exposes it.
  avgPowerW: number | null;
  avgHeartRateBpm: number | null;
  maxPowerW: number | null;
  totalCalories: number | null;
  totalTssLoad: number | null;
}

export interface GearInput {
  id: string;
  name: string;
  kind?: GearKind;
  brand?: string | null;
  model?: string | null;
  color?: string | null;
  isDefault?: boolean;
  appearance?: Record<string, unknown>;
  mileageM?: number;
  retiredAt?: string | null;
}

export interface NormalizedGearInput {
  id: string;
  name: string;
  kind: GearKind;
  brand: string | null;
  model: string | null;
  color: string | null;
  isDefault: boolean;
  appearance: Record<string, unknown>;
  mileageM: number;
  retiredAt: string | null;
}

// Boundary limits mirror public.gear constraints (0001_init.sql) so a valid
// local gear item can always upload.
export const GEAR_LIMITS = {
  nameChars: 80,
  brandChars: 60,
  modelChars: 60,
} as const;

export const GEAR_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface LocalGear {
  id: string;
  // Owner account id; null while the gear is an unclaimed guest item.
  userId: string | null;
  name: string;
  kind: GearKind;
  brand: string | null;
  model: string | null;
  color: string | null;
  isDefault: boolean;
  appearance: Record<string, unknown>;
  // Stored/cloud mileage snapshot in metres. Total mileage shown in the UI and
  // uploaded to the cloud is derived on read from linked rides (totalMileageM).
  mileageM: number;
  // Sum of distance_m of linked non-deleted rides (local + cloud-downloaded).
  totalMileageM: number;
  // Number of linked non-deleted rides.
  rideCount: number;
  retiredAt: string | null;
  origin: ActivityOrigin;
  uploadState: ActivityUploadState;
  // Server `updated_at` at the last successful gear upload/download (ISO).
  cloudUpdatedAt: string | null;
  syncedAt: string | null;
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
  // Set while a synced gear delete is waiting to propagate to the cloud.
  deletedAt: string | null;
}

export interface SyncQueueInput {
  entityType: string;
  entityId: string;
  operation: SyncOperation;
  payload?: Record<string, unknown>;
  nextAttemptAt?: string | null;
}

export interface NormalizedSyncQueueInput {
  entityType: string;
  entityId: string;
  operation: SyncOperation;
  payload: Record<string, unknown>;
  nextAttemptAt: string | null;
}

export interface SyncQueueEntry {
  id: number;
  entityType: string;
  entityId: string;
  operation: SyncOperation;
  payload: Record<string, unknown>;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  createdAt: string;
}

export interface ActivityError {
  code: "invalid_input" | "unavailable" | "storage_error";
  message: string;
}

export type ActivityRecordResult =
  | { ok: true; activity: LocalActivity; created: boolean }
  | { ok: false; error: ActivityError };

export type ActivityListResult =
  | { ok: true; activities: LocalActivity[]; total: number }
  | { ok: false; error: ActivityError };

export type ActivityGetResult =
  | { ok: true; activity: LocalActivity | null }
  | { ok: false; error: ActivityError };

export type ActivityStatsResult =
  | { ok: true; stats: ActivityStats }
  | { ok: false; error: ActivityError };

// Bridge exposed as `window.caferide.activities` by the preload script.
export interface CaferideActivitiesBridge {
  record(summary: ActivitySummaryInput): Promise<ActivityRecordResult>;
  list(query?: ActivityListQuery): Promise<ActivityListResult>;
  get(id: string): Promise<ActivityGetResult>;
  stats(): Promise<ActivityStatsResult>;
}

// ---- Boundary validators / sanitizers -------------------------------------

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

export function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return UUID_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function validateJsonObject(
  value: unknown,
  field: string,
  maxChars: number,
): ValidationResult<Record<string, unknown>> {
  if (value === undefined || value === null) return { ok: true, value: {} };
  if (!isPlainObject(value)) return { ok: false, error: `${field} must be a JSON object.` };
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return { ok: false, error: `${field} is not JSON-serializable.` };
  }
  if (typeof json !== "string") return { ok: false, error: `${field} is not JSON-serializable.` };
  if (json.length > maxChars) {
    return { ok: false, error: `${field} is too large (max ${maxChars} characters).` };
  }
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isPlainObject(parsed)) return { ok: false, error: `${field} must be a JSON object.` };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, error: `${field} is not JSON-serializable.` };
  }
}

function optionalText(
  value: unknown,
  field: string,
  maxLength: number,
): ValidationResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, error: `${field} must be a string.` };
  const cleaned = value.replace(CONTROL_RE, " ").trim();
  if (cleaned.length === 0) return { ok: true, value: null };
  if (cleaned.length > maxLength) {
    return { ok: false, error: `${field} is too long (max ${maxLength} characters).` };
  }
  return { ok: true, value: cleaned };
}

function requiredIsoTimestamp(value: unknown, field: string): ValidationResult<string> {
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, error: `${field} must be an ISO timestamp string.` };
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return { ok: false, error: `${field} must be a valid ISO timestamp.` };
  return { ok: true, value: new Date(ms).toISOString() };
}

function optionalIsoTimestamp(value: unknown, field: string): ValidationResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  return requiredIsoTimestamp(value, field);
}

function requiredNumber(
  value: unknown,
  field: string,
  max: number,
  integer = false,
): ValidationResult<number> {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return { ok: false, error: `${field} must be a finite non-negative number.` };
  }
  if (value > max) return { ok: false, error: `${field} exceeds the plausible maximum (${max}).` };
  return { ok: true, value: integer ? Math.round(value) : value };
}

function optionalMetric(
  value: unknown,
  field: string,
  max: number,
  min = 0,
): ValidationResult<number | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    return { ok: false, error: `${field} must be a finite number >= ${min}.` };
  }
  if (value > max) return { ok: false, error: `${field} exceeds the plausible maximum (${max}).` };
  return { ok: true, value };
}

export function normalizeActivitySummaryInput(
  value: unknown,
): ValidationResult<ActivitySummaryInput> {
  if (!isPlainObject(value)) return { ok: false, error: "Activity summary must be an object." };

  const id = normalizeUuid(value.id);
  if (!id) return { ok: false, error: "id must be a UUID." };

  const started = requiredIsoTimestamp(value.startedAt, "startedAt");
  if (!started.ok) return started;
  const ended = requiredIsoTimestamp(value.endedAt, "endedAt");
  if (!ended.ok) return ended;
  if (Date.parse(ended.value) < Date.parse(started.value)) {
    return { ok: false, error: "endedAt must not be before startedAt." };
  }

  const durationS = requiredNumber(value.durationS, "durationS", ACTIVITY_LIMITS.durationS, true);
  if (!durationS.ok) return durationS;
  const distanceM = requiredNumber(value.distanceM, "distanceM", ACTIVITY_LIMITS.distanceM);
  if (!distanceM.ok) return distanceM;
  const elevationGainM = requiredNumber(
    value.elevationGainM,
    "elevationGainM",
    ACTIVITY_LIMITS.elevationGainM,
  );
  if (!elevationGainM.ok) return elevationGainM;

  const avgPowerW = optionalMetric(value.avgPowerW, "avgPowerW", ACTIVITY_LIMITS.powerW);
  if (!avgPowerW.ok) return avgPowerW;
  const maxPowerW = optionalMetric(value.maxPowerW, "maxPowerW", ACTIVITY_LIMITS.powerW);
  if (!maxPowerW.ok) return maxPowerW;
  const avgHrBpm = optionalMetric(value.avgHrBpm, "avgHrBpm", ACTIVITY_LIMITS.hrBpm, 1);
  if (!avgHrBpm.ok) return avgHrBpm;
  const maxHrBpm = optionalMetric(value.maxHrBpm, "maxHrBpm", ACTIVITY_LIMITS.hrBpm, 1);
  if (!maxHrBpm.ok) return maxHrBpm;
  const avgCadenceRpm = optionalMetric(
    value.avgCadenceRpm,
    "avgCadenceRpm",
    ACTIVITY_LIMITS.cadenceRpm,
  );
  if (!avgCadenceRpm.ok) return avgCadenceRpm;
  const maxCadenceRpm = optionalMetric(
    value.maxCadenceRpm,
    "maxCadenceRpm",
    ACTIVITY_LIMITS.cadenceRpm,
  );
  if (!maxCadenceRpm.ok) return maxCadenceRpm;
  const avgSpeedMps = optionalMetric(value.avgSpeedMps, "avgSpeedMps", ACTIVITY_LIMITS.speedMps);
  if (!avgSpeedMps.ok) return avgSpeedMps;
  const maxSpeedMps = optionalMetric(value.maxSpeedMps, "maxSpeedMps", ACTIVITY_LIMITS.speedMps);
  if (!maxSpeedMps.ok) return maxSpeedMps;
  const calories = optionalMetric(value.calories, "calories", ACTIVITY_LIMITS.calories);
  if (!calories.ok) return calories;
  const tssLoad = optionalMetric(value.tssLoad, "tssLoad", ACTIVITY_LIMITS.tssLoad);
  if (!tssLoad.ok) return tssLoad;

  const workoutId = optionalText(value.workoutId, "workoutId", 128);
  if (!workoutId.ok) return workoutId;
  const workoutName = optionalText(value.workoutName, "workoutName", 200);
  if (!workoutName.ok) return workoutName;
  const routeId = optionalText(value.routeId, "routeId", 128);
  if (!routeId.ok) return routeId;
  const routeName = optionalText(value.routeName, "routeName", 200);
  if (!routeName.ok) return routeName;

  let gearId: string | null = null;
  if (value.gearId !== undefined && value.gearId !== null) {
    gearId = normalizeUuid(value.gearId);
    if (!gearId) return { ok: false, error: "gearId must be a UUID or null." };
  }

  const summary = validateJsonObject(
    value.summary,
    "summary",
    ACTIVITY_LIMITS.summaryJsonChars,
  );
  if (!summary.ok) return summary;

  return {
    ok: true,
    value: {
      id,
      startedAt: started.value,
      endedAt: ended.value,
      durationS: durationS.value,
      distanceM: distanceM.value,
      elevationGainM: elevationGainM.value,
      avgPowerW: avgPowerW.value,
      maxPowerW: maxPowerW.value,
      avgHrBpm: avgHrBpm.value,
      maxHrBpm: maxHrBpm.value,
      avgCadenceRpm: avgCadenceRpm.value,
      maxCadenceRpm: maxCadenceRpm.value,
      avgSpeedMps: avgSpeedMps.value,
      maxSpeedMps: maxSpeedMps.value,
      calories: calories.value,
      tssLoad: tssLoad.value,
      workoutId: workoutId.value,
      workoutName: workoutName.value,
      routeId: routeId.value,
      routeName: routeName.value,
      gearId,
      summary: summary.value,
    },
  };
}

export function normalizeActivityListQuery(
  value: unknown,
): ValidationResult<NormalizedActivityListQuery> {
  if (value === undefined || value === null) {
    return { ok: true, value: { limit: ACTIVITY_LIST_DEFAULT_LIMIT, offset: 0 } };
  }
  if (!isPlainObject(value)) return { ok: false, error: "Activity list query must be an object." };

  let limit = ACTIVITY_LIST_DEFAULT_LIMIT;
  if (value.limit !== undefined && value.limit !== null) {
    if (typeof value.limit !== "number" || !Number.isFinite(value.limit)) {
      return { ok: false, error: "limit must be a finite number." };
    }
    limit = Math.max(1, Math.min(ACTIVITY_LIST_MAX_LIMIT, Math.floor(value.limit)));
  }

  let offset = 0;
  if (value.offset !== undefined && value.offset !== null) {
    if (typeof value.offset !== "number" || !Number.isFinite(value.offset)) {
      return { ok: false, error: "offset must be a finite number." };
    }
    offset = Math.max(0, Math.floor(value.offset));
  }

  return { ok: true, value: { limit, offset } };
}

export function normalizeGearInput(value: unknown): ValidationResult<NormalizedGearInput> {
  if (!isPlainObject(value)) return { ok: false, error: "Gear must be an object." };

  const id = normalizeUuid(value.id);
  if (!id) return { ok: false, error: "id must be a UUID." };

  const name = optionalText(value.name, "name", GEAR_LIMITS.nameChars);
  if (!name.ok) return name;
  if (name.value === null) return { ok: false, error: "name is required." };

  let kind: GearKind = "bike";
  if (value.kind !== undefined && value.kind !== null) {
    if (typeof value.kind !== "string" || !(GEAR_KINDS as readonly string[]).includes(value.kind)) {
      return { ok: false, error: `kind must be one of ${GEAR_KINDS.join(", ")}.` };
    }
    kind = value.kind as GearKind;
  }

  const brand = optionalText(value.brand, "brand", GEAR_LIMITS.brandChars);
  if (!brand.ok) return brand;
  const model = optionalText(value.model, "model", GEAR_LIMITS.modelChars);
  if (!model.ok) return model;

  let color: string | null = null;
  if (value.color !== undefined && value.color !== null) {
    if (typeof value.color !== "string") {
      return { ok: false, error: "color must be a #RRGGBB hex color or empty." };
    }
    const trimmedColor = value.color.trim();
    if (trimmedColor.length > 0) {
      if (!GEAR_HEX_COLOR_RE.test(trimmedColor)) {
        return { ok: false, error: "color must be a #RRGGBB hex color or empty." };
      }
      color = trimmedColor.toLowerCase();
    }
  }

  let isDefault = false;
  if (value.isDefault !== undefined && value.isDefault !== null) {
    if (typeof value.isDefault !== "boolean") {
      return { ok: false, error: "isDefault must be a boolean." };
    }
    isDefault = value.isDefault;
  }

  const appearance = validateJsonObject(
    value.appearance,
    "appearance",
    ACTIVITY_LIMITS.appearanceJsonChars,
  );
  if (!appearance.ok) return appearance;

  let mileageM = 0;
  if (value.mileageM !== undefined && value.mileageM !== null) {
    const parsed = requiredNumber(value.mileageM, "mileageM", ACTIVITY_LIMITS.distanceM);
    if (!parsed.ok) return parsed;
    mileageM = parsed.value;
  }

  const retiredAt = optionalIsoTimestamp(value.retiredAt, "retiredAt");
  if (!retiredAt.ok) return retiredAt;

  if (isDefault && retiredAt.value !== null) {
    return { ok: false, error: "Retired gear can't be the default." };
  }

  return {
    ok: true,
    value: {
      id,
      name: name.value,
      kind,
      brand: brand.value,
      model: model.value,
      color,
      isDefault,
      appearance: appearance.value,
      mileageM,
      retiredAt: retiredAt.value,
    },
  };
}

export function normalizeSyncQueueInput(value: unknown): ValidationResult<NormalizedSyncQueueInput> {
  if (!isPlainObject(value)) return { ok: false, error: "Sync queue entry must be an object." };

  const entityType = optionalText(value.entityType, "entityType", 64);
  if (!entityType.ok) return entityType;
  if (entityType.value === null) return { ok: false, error: "entityType is required." };

  const entityId = optionalText(value.entityId, "entityId", 128);
  if (!entityId.ok) return entityId;
  if (entityId.value === null) return { ok: false, error: "entityId is required." };

  if (value.operation !== "upsert" && value.operation !== "delete") {
    return { ok: false, error: "operation must be upsert or delete." };
  }

  const payload = validateJsonObject(
    value.payload,
    "payload",
    ACTIVITY_LIMITS.summaryJsonChars,
  );
  if (!payload.ok) return payload;

  const nextAttemptAt = optionalIsoTimestamp(value.nextAttemptAt, "nextAttemptAt");
  if (!nextAttemptAt.ok) return nextAttemptAt;

  return {
    ok: true,
    value: {
      entityType: entityType.value,
      entityId: entityId.value,
      operation: value.operation,
      payload: payload.value,
      nextAttemptAt: nextAttemptAt.value,
    },
  };
}
