// Local SQLite ride-history store owned exclusively by the Electron main
// process. Uses Node's built-in `node:sqlite` (Electron 45 bundles Node 24 /
// SQLite 3.54; tests run on Node 22's built-in SQLite), so there is no native
// module to rebuild or package. WAL + foreign keys + busy timeout are enabled
// on every open and schema changes run through versioned migrations.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  ACTIVITY_SOURCE,
  DEFAULT_UPLOAD_STATE,
  normalizeActivityListQuery,
  normalizeActivitySummaryInput,
  normalizeGearInput,
  normalizeSyncQueueInput,
  normalizeUuid,
  type ActivityListQuery,
  type ActivityStats,
  type ActivityUploadState,
  type LocalActivity,
  type LocalGear,
  type NormalizedSyncQueueInput,
  type SyncOperation,
  type SyncQueueEntry,
} from "./activity-contract";
import { normalizeAppearance } from "./appearance-contract";
import {
  DEFAULT_PROFILE_FIELDS,
  guestProfileHasLocalEdits,
  normalizeProfilePatch,
  normalizeProfileUnits,
  normalizeProfileVisibility,
  type LocalProfile,
  type NormalizedProfileFields,
} from "./profile-contract";
import {
  decideActivityMerge,
  decideGearMerge,
  decideProfileMerge,
  type MappedCloudActivity,
  type MappedCloudGear,
  type MappedCloudProfile,
} from "./sync-mapping";
import {
  isLeaderboardMetric,
  isLeaderboardPeriod,
  type BlockedUser,
  type LeaderboardMetric,
  type LeaderboardPeriod,
  type LeaderboardRow,
  type SocialFriend,
  type SocialRequest,
} from "./social-contract";
import type { StravaUploadState } from "./strava-contract";

type SqliteValue = string | number | bigint | null | Uint8Array;

export interface SqliteRunResult {
  changes: number;
  lastInsertRowid: number;
}

export interface SqliteStatement {
  run(...params: SqliteValue[]): SqliteRunResult;
  get(...params: SqliteValue[]): Record<string, unknown> | undefined;
  all(...params: SqliteValue[]): Record<string, unknown>[];
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface RawSqliteStatement {
  run(...params: SqliteValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqliteValue[]): unknown;
  all(...params: SqliteValue[]): unknown[];
}

interface RawSqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): RawSqliteStatement;
  close(): void;
}

export interface NodeSqliteModule {
  DatabaseSync: new (location: string) => RawSqliteDatabase;
}

export class LocalStoreValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalStoreValidationError";
  }
}

export function isLocalStoreValidationError(error: unknown): error is LocalStoreValidationError {
  return error instanceof LocalStoreValidationError;
}

// Visible-to-viewer lookups fail with this when the row is missing, belongs to
// another account/scope, or is a pending-delete tombstone.
export class LocalStoreNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalStoreNotFoundError";
  }
}

export function isLocalStoreNotFoundError(error: unknown): error is LocalStoreNotFoundError {
  return error instanceof LocalStoreNotFoundError;
}

// Resolve Electron's `node:sqlite` through the runtime builtin hook so the
// desktop TypeScript build does not depend on Node 22+ type declarations.
export function loadNodeSqlite(): NodeSqliteModule {
  const getBuiltinModule = (
    process as unknown as { getBuiltinModule?: (id: string) => unknown }
  ).getBuiltinModule;
  if (typeof getBuiltinModule !== "function") {
    throw new Error("Built-in node:sqlite is unavailable in this runtime.");
  }
  const moduleValue = getBuiltinModule.call(process, "node:sqlite") as
    | Partial<NodeSqliteModule>
    | undefined;
  if (!moduleValue || typeof moduleValue.DatabaseSync !== "function") {
    throw new Error("Built-in node:sqlite is unavailable in this runtime.");
  }
  return moduleValue as NodeSqliteModule;
}

export function openSqliteDatabase(dbPath: string): SqliteDatabase {
  const sqlite = loadNodeSqlite();
  const raw = new sqlite.DatabaseSync(dbPath);
  let closed = false;
  return {
    exec(sql: string): void {
      raw.exec(sql);
    },
    prepare(sql: string): SqliteStatement {
      const statement = raw.prepare(sql);
      return {
        run(...params: SqliteValue[]): SqliteRunResult {
          const result = statement.run(...params);
          return {
            changes: Number(result.changes),
            lastInsertRowid: Number(result.lastInsertRowid),
          };
        },
        get(...params: SqliteValue[]): Record<string, unknown> | undefined {
          const row = statement.get(...params);
          return row !== null && typeof row === "object"
            ? (row as Record<string, unknown>)
            : undefined;
        },
        all(...params: SqliteValue[]): Record<string, unknown>[] {
          const rows = statement.all(...params);
          return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
        },
      };
    },
    close(): void {
      if (closed) return;
      closed = true;
      raw.close();
    },
  };
}

// `~/.caferide/caferide.db` by default; tests/smoke runs isolate with
// CAFERIDE_DB_FILE (same convention as CAFERIDE_WORKOUTS_FILE).
export function resolveLocalDbPath(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const override = env.CAFERIDE_DB_FILE;
  if (typeof override === "string" && override.trim().length > 0) {
    return path.resolve(override.trim());
  }
  return path.join(homeDir, ".caferide", "caferide.db");
}

export interface LocalMigration {
  version: number;
  name: string;
  sql: string;
}

export const LOCAL_MIGRATIONS: readonly LocalMigration[] = [
  {
    version: 1,
    name: "activities_gear_sync_queue",
    sql: `
      CREATE TABLE gear (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        kind TEXT NOT NULL DEFAULT 'bike'
          CHECK (kind IN ('bike', 'shoes', 'trainer', 'other')),
        is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
        appearance_json TEXT NOT NULL DEFAULT '{}',
        mileage_m REAL NOT NULL DEFAULT 0 CHECK (mileage_m >= 0),
        retired_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX idx_gear_single_default ON gear (is_default) WHERE is_default = 1;

      CREATE TABLE activities (
        id TEXT PRIMARY KEY NOT NULL,
        user_id TEXT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT NOT NULL,
        duration_s INTEGER NOT NULL CHECK (duration_s >= 0),
        distance_m REAL NOT NULL DEFAULT 0 CHECK (distance_m >= 0),
        elevation_gain_m REAL NOT NULL DEFAULT 0 CHECK (elevation_gain_m >= 0),
        avg_power_w REAL NULL CHECK (avg_power_w IS NULL OR avg_power_w >= 0),
        max_power_w REAL NULL CHECK (max_power_w IS NULL OR max_power_w >= 0),
        avg_hr_bpm REAL NULL CHECK (avg_hr_bpm IS NULL OR avg_hr_bpm >= 0),
        max_hr_bpm REAL NULL CHECK (max_hr_bpm IS NULL OR max_hr_bpm >= 0),
        avg_cadence_rpm REAL NULL CHECK (avg_cadence_rpm IS NULL OR avg_cadence_rpm >= 0),
        max_cadence_rpm REAL NULL CHECK (max_cadence_rpm IS NULL OR max_cadence_rpm >= 0),
        avg_speed_mps REAL NULL CHECK (avg_speed_mps IS NULL OR avg_speed_mps >= 0),
        max_speed_mps REAL NULL CHECK (max_speed_mps IS NULL OR max_speed_mps >= 0),
        calories REAL NULL CHECK (calories IS NULL OR calories >= 0),
        tss_load REAL NULL CHECK (tss_load IS NULL OR tss_load >= 0),
        workout_id TEXT NULL,
        workout_name TEXT NULL,
        route_id TEXT NULL,
        route_name TEXT NULL,
        gear_id TEXT NULL REFERENCES gear (id) ON DELETE SET NULL,
        source TEXT NOT NULL DEFAULT 'caferide',
        is_historic INTEGER NOT NULL DEFAULT 0 CHECK (is_historic IN (0, 1)),
        summary_json TEXT NOT NULL DEFAULT '{}',
        upload_state TEXT NOT NULL DEFAULT 'pending'
          CHECK (upload_state IN ('local', 'pending', 'synced', 'failed')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT NULL
      );

      CREATE INDEX idx_activities_started_at
        ON activities (started_at DESC, created_at DESC, id DESC)
        WHERE deleted_at IS NULL;
      CREATE INDEX idx_activities_user_started ON activities (user_id, started_at DESC);
      CREATE INDEX idx_activities_upload_state ON activities (upload_state)
        WHERE deleted_at IS NULL;

      CREATE TABLE sync_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) > 0),
        entity_id TEXT NOT NULL CHECK (length(trim(entity_id)) > 0),
        operation TEXT NOT NULL CHECK (operation IN ('upsert', 'delete')),
        payload_json TEXT NOT NULL DEFAULT '{}',
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        next_attempt_at TEXT NULL,
        last_error TEXT NULL,
        created_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX idx_sync_queue_entity_operation
        ON sync_queue (entity_type, entity_id, operation);
      CREATE INDEX idx_sync_queue_due ON sync_queue (next_attempt_at, id);
    `,
  },
  {
    version: 2,
    name: "sync_metadata",
    sql: `
      ALTER TABLE activities ADD COLUMN origin TEXT NOT NULL DEFAULT 'local'
        CHECK (origin IN ('local', 'cloud'));
      ALTER TABLE activities ADD COLUMN cloud_updated_at TEXT NULL;
      ALTER TABLE activities ADD COLUMN synced_at TEXT NULL;
      ALTER TABLE activities ADD COLUMN claimed_at TEXT NULL;

      CREATE INDEX idx_activities_user_upload
        ON activities (user_id, upload_state)
        WHERE deleted_at IS NULL;
      CREATE INDEX idx_activities_origin ON activities (origin);
    `,
  },
  {
    version: 3,
    name: "gear_sync_metadata",
    sql: `
      ALTER TABLE gear ADD COLUMN brand TEXT NULL;
      ALTER TABLE gear ADD COLUMN model TEXT NULL;
      ALTER TABLE gear ADD COLUMN color TEXT NULL;
      ALTER TABLE gear ADD COLUMN user_id TEXT NULL;
      ALTER TABLE gear ADD COLUMN origin TEXT NOT NULL DEFAULT 'local'
        CHECK (origin IN ('local', 'cloud'));
      ALTER TABLE gear ADD COLUMN upload_state TEXT NOT NULL DEFAULT 'pending'
        CHECK (upload_state IN ('local', 'pending', 'synced', 'failed'));
      ALTER TABLE gear ADD COLUMN cloud_updated_at TEXT NULL;
      ALTER TABLE gear ADD COLUMN synced_at TEXT NULL;
      ALTER TABLE gear ADD COLUMN claimed_at TEXT NULL;
      ALTER TABLE gear ADD COLUMN deleted_at TEXT NULL;

      -- One default per owner scope (each account, plus the unclaimed guest
      -- scope). COALESCE keeps the guest scope (user_id NULL) unique too.
      DROP INDEX idx_gear_single_default;
      CREATE UNIQUE INDEX idx_gear_single_default_per_owner
        ON gear (COALESCE(user_id, '')) WHERE is_default = 1;

      CREATE INDEX idx_gear_user ON gear (user_id);
      CREATE INDEX idx_gear_user_upload ON gear (user_id, upload_state)
        WHERE deleted_at IS NULL;
      CREATE INDEX idx_gear_origin ON gear (origin);
      CREATE INDEX idx_activities_gear_id ON activities (gear_id)
        WHERE gear_id IS NOT NULL;
    `,
  },
  {
    version: 4,
    name: "rider_profile_sync",
    sql: `
      CREATE TABLE rider_profiles (
        scope TEXT PRIMARY KEY NOT NULL CHECK (length(scope) > 0),
        user_id TEXT NULL,
        handle TEXT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        avatar_key TEXT NULL,
        weight_kg REAL NOT NULL DEFAULT 75 CHECK (weight_kg BETWEEN 30 AND 250),
        ftp_w INTEGER NOT NULL DEFAULT 200 CHECK (ftp_w BETWEEN 50 AND 600),
        units TEXT NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial')),
        visibility TEXT NOT NULL DEFAULT 'friends'
          CHECK (visibility IN ('friends', 'private', 'public')),
        leaderboard_opt_out INTEGER NOT NULL DEFAULT 0
          CHECK (leaderboard_opt_out IN (0, 1)),
        appearance_json TEXT NOT NULL DEFAULT '{}',
        origin TEXT NOT NULL DEFAULT 'local' CHECK (origin IN ('local', 'cloud')),
        upload_state TEXT NOT NULL DEFAULT 'local'
          CHECK (upload_state IN ('local', 'pending', 'synced', 'failed')),
        cloud_updated_at TEXT NULL,
        synced_at TEXT NULL,
        claimed_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((scope = 'guest' AND user_id IS NULL) OR (scope = user_id))
      );

      CREATE INDEX idx_rider_profiles_user_upload
        ON rider_profiles (user_id, upload_state);
    `,
  },
  {
    version: 5,
    name: "social_cache",
    sql: `
      CREATE TABLE friends_cache (
        scope TEXT NOT NULL CHECK (length(scope) > 0),
        friendship_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_key TEXT NULL,
        friends_since TEXT NULL,
        PRIMARY KEY (scope, user_id)
      );

      CREATE TABLE friend_requests_cache (
        scope TEXT NOT NULL CHECK (length(scope) > 0),
        friendship_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('incoming', 'outgoing')),
        user_id TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_key TEXT NULL,
        created_at TEXT NULL,
        PRIMARY KEY (scope, friendship_id)
      );

      CREATE TABLE blocked_users_cache (
        scope TEXT NOT NULL CHECK (length(scope) > 0),
        user_id TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_key TEXT NULL,
        blocked_at TEXT NULL,
        PRIMARY KEY (scope, user_id)
      );

      CREATE TABLE leaderboard_cache (
        scope TEXT NOT NULL CHECK (length(scope) > 0),
        metric TEXT NOT NULL,
        period TEXT NOT NULL,
        rank INTEGER NOT NULL CHECK (rank >= 0),
        user_id TEXT NOT NULL,
        handle TEXT NOT NULL,
        display_name TEXT NOT NULL,
        avatar_key TEXT NULL,
        value REAL NOT NULL,
        is_self INTEGER NOT NULL CHECK (is_self IN (0, 1)),
        PRIMARY KEY (scope, metric, period, user_id)
      );

      CREATE TABLE social_cache_meta (
        scope TEXT NOT NULL CHECK (length(scope) > 0),
        cache_key TEXT NOT NULL CHECK (length(cache_key) > 0),
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (scope, cache_key)
      );
    `,
  },
  {
    version: 6,
    name: "external_uploads",
    sql: `
      CREATE TABLE external_uploads (
        user_id TEXT NOT NULL CHECK (length(user_id) > 0),
        activity_id TEXT NOT NULL REFERENCES activities (id) ON DELETE CASCADE,
        provider TEXT NOT NULL DEFAULT 'strava' CHECK (length(trim(provider)) > 0),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'uploaded', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        next_attempt_at TEXT NULL,
        last_error TEXT NULL,
        external_activity_id TEXT NULL,
        uploaded_at TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, activity_id, provider)
      );

      CREATE INDEX idx_external_uploads_user_status
        ON external_uploads (user_id, status);
      CREATE INDEX idx_external_uploads_due
        ON external_uploads (status, next_attempt_at);
    `,
  },
];

export const LATEST_LOCAL_SCHEMA_VERSION =
  LOCAL_MIGRATIONS[LOCAL_MIGRATIONS.length - 1]?.version ?? 0;

export function readUserVersion(db: SqliteDatabase): number {
  const row = db.prepare("PRAGMA user_version").get();
  const value = row ? row.user_version : 0;
  return typeof value === "number" ? value : Number(value ?? 0);
}

export function configureLocalDatabase(db: SqliteDatabase): void {
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = NORMAL;");
}

export interface MigrationResult {
  version: number;
  applied: number[];
}

export function migrateLocalDatabase(db: SqliteDatabase): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const current = readUserVersion(db);
  if (current > LATEST_LOCAL_SCHEMA_VERSION) {
    throw new Error(
      `Local database schema version ${current} is newer than supported version ${LATEST_LOCAL_SCHEMA_VERSION}.`,
    );
  }

  const applied: number[] = [];
  for (const migration of LOCAL_MIGRATIONS) {
    if (migration.version <= current) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      db.prepare(
        `INSERT INTO schema_migrations (version, name, applied_at)
         VALUES (?, ?, ?)
         ON CONFLICT(version) DO UPDATE SET
           name = excluded.name,
           applied_at = excluded.applied_at`,
      ).run(migration.version, migration.name, new Date().toISOString());
      // PRAGMA user_version accepts only a literal; migration.version is a
      // validated integer from our own static migration list.
      db.exec(`PRAGMA user_version = ${migration.version};`);
      db.exec("COMMIT");
      applied.push(migration.version);
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failures so the original error surfaces.
      }
      throw error;
    }
  }

  return { version: readUserVersion(db), applied };
}

function ensureParentDirectory(dbPath: string): void {
  if (dbPath === ":memory:" || dbPath.startsWith("file:")) return;
  const resolved = path.resolve(dbPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
}

const ACTIVITY_COLUMNS = `id, user_id, started_at, ended_at, duration_s, distance_m,
  elevation_gain_m, avg_power_w, max_power_w, avg_hr_bpm, max_hr_bpm,
  avg_cadence_rpm, max_cadence_rpm, avg_speed_mps, max_speed_mps, calories,
  tss_load, workout_id, workout_name, route_id, route_name, gear_id, source,
  is_historic, summary_json, upload_state, created_at, updated_at, deleted_at,
  origin, cloud_updated_at, synced_at, claimed_at`;

const ACTIVITY_COLUMN_LIST = ACTIVITY_COLUMNS.split(",").map((column) => column.trim());
const INSERT_PLACEHOLDERS = ACTIVITY_COLUMN_LIST.map(() => "?").join(", ");

const INSERT_ACTIVITY_SQL = `
  INSERT INTO activities (${ACTIVITY_COLUMNS})
  VALUES (${INSERT_PLACEHOLDERS})
`;

// Merged cloud rows are written in full (cloud-only inserts / newer updates).
const UPDATE_MERGED_ACTIVITY_SQL = `
  UPDATE activities SET
    started_at = ?,
    ended_at = ?,
    duration_s = ?,
    distance_m = ?,
    elevation_gain_m = ?,
    avg_power_w = ?,
    max_power_w = ?,
    avg_hr_bpm = ?,
    max_hr_bpm = ?,
    avg_cadence_rpm = ?,
    max_cadence_rpm = ?,
    avg_speed_mps = ?,
    max_speed_mps = ?,
    calories = ?,
    tss_load = ?,
    workout_id = ?,
    workout_name = ?,
    route_id = ?,
    route_name = ?,
    gear_id = COALESCE(?, gear_id),
    is_historic = ?,
    summary_json = ?,
    upload_state = 'synced',
    cloud_updated_at = ?,
    synced_at = ?
  WHERE id = ? AND user_id = ? AND deleted_at IS NULL
`;

const UPDATE_ACTIVITY_SQL = `
  UPDATE activities SET
    started_at = ?,
    ended_at = ?,
    duration_s = ?,
    distance_m = ?,
    elevation_gain_m = ?,
    avg_power_w = ?,
    max_power_w = ?,
    avg_hr_bpm = ?,
    max_hr_bpm = ?,
    avg_cadence_rpm = ?,
    max_cadence_rpm = ?,
    avg_speed_mps = ?,
    max_speed_mps = ?,
    calories = ?,
    tss_load = ?,
    workout_id = ?,
    workout_name = ?,
    route_id = ?,
    route_name = ?,
    gear_id = ?,
    source = ?,
    is_historic = ?,
    summary_json = ?,
    upload_state = ?,
    updated_at = ?,
    deleted_at = NULL
  WHERE id = ?
`;

const INSERT_SYNC_QUEUE_SQL = `
  INSERT INTO sync_queue
    (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
  VALUES (?, ?, ?, ?, 0, ?, NULL, ?)
  ON CONFLICT(entity_type, entity_id, operation) DO NOTHING
`;

const GEAR_RAW_COLUMNS = `id, user_id, name, kind, brand, model, color,
  is_default, appearance_json, mileage_m, retired_at, origin, upload_state,
  cloud_updated_at, synced_at, claimed_at, created_at, updated_at, deleted_at`;

// Gear reads derive total mileage + ride count from linked, non-deleted rides
// (local and cloud-downloaded) so mileage updates as soon as a ride is
// recorded or synced, without a denormalized counter to keep in step.
const GEAR_SELECT_SQL = `
  SELECT g.id, g.user_id, g.name, g.kind, g.brand, g.model, g.color,
         g.is_default, g.appearance_json, g.mileage_m, g.retired_at,
         g.origin, g.upload_state, g.cloud_updated_at, g.synced_at,
         g.claimed_at, g.created_at, g.updated_at, g.deleted_at,
         COALESCE((
           SELECT SUM(a.distance_m) FROM activities a
           WHERE a.gear_id = g.id AND a.deleted_at IS NULL
             AND a.user_id IS g.user_id
         ), 0) AS total_mileage_m,
         (
           SELECT COUNT(*) FROM activities a
           WHERE a.gear_id = g.id AND a.deleted_at IS NULL
             AND a.user_id IS g.user_id
         ) AS ride_count
  FROM gear g`;

const INSERT_GEAR_SQL = `
  INSERT INTO gear (${GEAR_RAW_COLUMNS})
  VALUES (${GEAR_RAW_COLUMNS.split(",").map(() => "?").join(", ")})
`;

const UPDATE_GEAR_SQL = `
  UPDATE gear SET
    name = ?,
    kind = ?,
    brand = ?,
    model = ?,
    color = ?,
    is_default = ?,
    appearance_json = ?,
    mileage_m = ?,
    retired_at = ?,
    upload_state = ?,
    updated_at = ?,
    deleted_at = NULL
  WHERE id = ?
`;

const INSERT_GEAR_QUEUE_SQL = `
  INSERT INTO sync_queue
    (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
  VALUES ('gear', ?, ?, '{}', 0, NULL, NULL, ?)
  ON CONFLICT(entity_type, entity_id, operation) DO NOTHING
`;

const PROFILE_GUEST_SCOPE = "guest";
const PROFILE_RAW_COLUMNS = `scope, user_id, handle, display_name, avatar_key,
  weight_kg, ftp_w, units, visibility, leaderboard_opt_out, appearance_json,
  origin, upload_state, cloud_updated_at, synced_at, claimed_at, created_at,
  updated_at`;

const INSERT_PROFILE_SQL = `
  INSERT INTO rider_profiles (${PROFILE_RAW_COLUMNS})
  VALUES (${PROFILE_RAW_COLUMNS.split(",").map(() => "?").join(", ")})
`;

const UPDATE_PROFILE_SQL = `
  UPDATE rider_profiles SET
    handle = ?,
    display_name = ?,
    weight_kg = ?,
    ftp_w = ?,
    units = ?,
    visibility = ?,
    leaderboard_opt_out = ?,
    appearance_json = ?,
    upload_state = ?,
    updated_at = ?
  WHERE scope = ?
`;

const INSERT_PROFILE_QUEUE_SQL = `
  INSERT INTO sync_queue
    (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
  VALUES ('profile', ?, 'upsert', '{}', 0, NULL, NULL, ?)
  ON CONFLICT(entity_type, entity_id, operation) DO NOTHING
`;

function asString(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

function asOptionalString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asOptionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseJsonObject(text: unknown): Record<string, unknown> {
  if (typeof text !== "string" || text.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Corrupt JSON never blocks reading the rest of the history.
  }
  return {};
}

function asUploadState(value: unknown): ActivityUploadState {
  return value === "local" || value === "pending" || value === "synced" || value === "failed"
    ? value
    : DEFAULT_UPLOAD_STATE;
}

function isUploadState(value: unknown): value is ActivityUploadState {
  return value === "local" || value === "pending" || value === "synced" || value === "failed";
}

function requireUuid(value: string, field: string): string {
  const normalized = normalizeUuid(value);
  if (!normalized) throw new LocalStoreValidationError(`${field} must be a UUID.`);
  return normalized;
}

function mapActivityRow(row: Record<string, unknown>): LocalActivity {
  return {
    id: asString(row.id),
    userId: asOptionalString(row.user_id),
    startedAt: asString(row.started_at),
    endedAt: asString(row.ended_at),
    durationS: asNumber(row.duration_s),
    distanceM: asNumber(row.distance_m),
    elevationGainM: asNumber(row.elevation_gain_m),
    avgPowerW: asOptionalNumber(row.avg_power_w),
    maxPowerW: asOptionalNumber(row.max_power_w),
    avgHrBpm: asOptionalNumber(row.avg_hr_bpm),
    maxHrBpm: asOptionalNumber(row.max_hr_bpm),
    avgCadenceRpm: asOptionalNumber(row.avg_cadence_rpm),
    maxCadenceRpm: asOptionalNumber(row.max_cadence_rpm),
    avgSpeedMps: asOptionalNumber(row.avg_speed_mps),
    maxSpeedMps: asOptionalNumber(row.max_speed_mps),
    calories: asOptionalNumber(row.calories),
    tssLoad: asOptionalNumber(row.tss_load),
    workoutId: asOptionalString(row.workout_id),
    workoutName: asOptionalString(row.workout_name),
    routeId: asOptionalString(row.route_id),
    routeName: asOptionalString(row.route_name),
    gearId: asOptionalString(row.gear_id),
    source: ACTIVITY_SOURCE,
    isHistoric: asNumber(row.is_historic) === 1,
    summary: parseJsonObject(row.summary_json),
    uploadState: asUploadState(row.upload_state),
    origin: row.origin === "cloud" ? "cloud" : "local",
    cloudUpdatedAt: asOptionalString(row.cloud_updated_at),
    syncedAt: asOptionalString(row.synced_at),
    claimedAt: asOptionalString(row.claimed_at),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asOptionalString(row.deleted_at),
  };
}

function mapGearRow(row: Record<string, unknown>): LocalGear {
  const kind = row.kind;
  return {
    id: asString(row.id),
    userId: asOptionalString(row.user_id),
    name: asString(row.name),
    kind:
      kind === "bike" || kind === "shoes" || kind === "trainer" || kind === "other"
        ? kind
        : "bike",
    brand: asOptionalString(row.brand),
    model: asOptionalString(row.model),
    color: asOptionalString(row.color),
    isDefault: asNumber(row.is_default) === 1,
    appearance: parseJsonObject(row.appearance_json),
    mileageM: asNumber(row.mileage_m),
    totalMileageM: asNumber(row.total_mileage_m),
    rideCount: asNumber(row.ride_count),
    retiredAt: asOptionalString(row.retired_at),
    origin: row.origin === "cloud" ? "cloud" : "local",
    uploadState: asUploadState(row.upload_state),
    cloudUpdatedAt: asOptionalString(row.cloud_updated_at),
    syncedAt: asOptionalString(row.synced_at),
    claimedAt: asOptionalString(row.claimed_at),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    deletedAt: asOptionalString(row.deleted_at),
  };
}

function mapProfileRow(row: Record<string, unknown>): LocalProfile {
  const scope = asString(row.scope);
  const userId = asOptionalString(row.user_id);
  return {
    scope,
    userId,
    handle: asOptionalString(row.handle),
    displayName: asString(row.display_name),
    avatarKey: asOptionalString(row.avatar_key),
    weightKg: asNumber(row.weight_kg, DEFAULT_PROFILE_FIELDS.weightKg),
    ftpW: Math.round(asNumber(row.ftp_w, DEFAULT_PROFILE_FIELDS.ftpW)),
    units: normalizeProfileUnits(row.units) ?? DEFAULT_PROFILE_FIELDS.units,
    visibility:
      normalizeProfileVisibility(row.visibility) ?? DEFAULT_PROFILE_FIELDS.visibility,
    leaderboardOptOut: asNumber(row.leaderboard_opt_out) === 1,
    appearance: normalizeAppearance(parseJsonObject(row.appearance_json)),
    origin: row.origin === "cloud" ? "cloud" : "local",
    uploadState: asUploadState(row.upload_state),
    cloudUpdatedAt: asOptionalString(row.cloud_updated_at),
    syncedAt: asOptionalString(row.synced_at),
    claimedAt: asOptionalString(row.claimed_at),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function profileScopeId(viewer: ActivityViewer | undefined): string {
  if (!viewer || viewer.userId === null) return PROFILE_GUEST_SCOPE;
  return normalizeOwnerId(viewer.userId);
}

function profileFieldsEqual(a: NormalizedProfileFields, b: NormalizedProfileFields): boolean {
  return (
    a.displayName === b.displayName &&
    a.handle === b.handle &&
    a.weightKg === b.weightKg &&
    a.ftpW === b.ftpW &&
    a.units === b.units &&
    a.visibility === b.visibility &&
    a.leaderboardOptOut === b.leaderboardOptOut &&
    JSON.stringify(a.appearance) === JSON.stringify(b.appearance)
  );
}

function profileFieldsOf(profile: LocalProfile): NormalizedProfileFields {
  return {
    displayName: profile.displayName,
    handle: profile.handle,
    weightKg: profile.weightKg,
    ftpW: profile.ftpW,
    units: profile.units,
    visibility: profile.visibility,
    leaderboardOptOut: profile.leaderboardOptOut,
    appearance: profile.appearance,
  };
}

function cleanSocialText(value: unknown, max: number, field: string): string {
  if (typeof value !== "string") throw new LocalStoreValidationError(`${field} must be text.`);
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > max) {
    throw new LocalStoreValidationError(`${field} is invalid.`);
  }
  return cleaned;
}

function optionalSocialText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, max) : null;
}

function optionalIsoText(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  return value.trim();
}

function normalizeCacheFriend(value: SocialFriend): SocialFriend {
  return {
    friendshipId: requireUuid(String(value.friendshipId ?? ""), "friend.friendshipId"),
    userId: requireUuid(String(value.userId ?? ""), "friend.userId"),
    handle: cleanSocialText(value.handle, 24, "friend.handle"),
    displayName: cleanSocialText(value.displayName, 80, "friend.displayName"),
    avatarKey: optionalSocialText(value.avatarKey, 512),
    friendsSince: optionalIsoText(value.friendsSince),
  };
}

function normalizeCacheRequest(value: SocialRequest): SocialRequest {
  if (value.direction !== "incoming" && value.direction !== "outgoing") {
    throw new LocalStoreValidationError("request.direction is invalid.");
  }
  return {
    friendshipId: requireUuid(String(value.friendshipId ?? ""), "request.friendshipId"),
    direction: value.direction,
    userId: requireUuid(String(value.userId ?? ""), "request.userId"),
    handle: cleanSocialText(value.handle, 24, "request.handle"),
    displayName: cleanSocialText(value.displayName, 80, "request.displayName"),
    avatarKey: optionalSocialText(value.avatarKey, 512),
    createdAt: optionalIsoText(value.createdAt),
  };
}

function normalizeCacheBlockedUser(value: BlockedUser): BlockedUser {
  return {
    userId: requireUuid(String(value.userId ?? ""), "blocked.userId"),
    handle: cleanSocialText(value.handle, 24, "blocked.handle"),
    displayName: cleanSocialText(value.displayName, 80, "blocked.displayName"),
    avatarKey: optionalSocialText(value.avatarKey, 512),
    blockedAt: optionalIsoText(value.blockedAt),
  };
}

function normalizeCacheLeaderboardRow(value: LeaderboardRow): LeaderboardRow {
  const rank = typeof value.rank === "number" && Number.isFinite(value.rank)
    ? Math.max(0, Math.floor(value.rank))
    : NaN;
  if (!Number.isFinite(rank)) {
    throw new LocalStoreValidationError("leaderboard.rank must be a number.");
  }
  const metricValue =
    typeof value.value === "number" && Number.isFinite(value.value)
      ? value.value
      : NaN;
  if (!Number.isFinite(metricValue) || metricValue < 0) {
    throw new LocalStoreValidationError("leaderboard.value must be non-negative.");
  }
  return {
    rank,
    userId: requireUuid(String(value.userId ?? ""), "leaderboard.userId"),
    handle: cleanSocialText(value.handle, 24, "leaderboard.handle"),
    displayName: cleanSocialText(value.displayName, 80, "leaderboard.displayName"),
    avatarKey: optionalSocialText(value.avatarKey, 512),
    value: metricValue,
    isSelf: value.isSelf === true,
  };
}

function mapCachedFriendRow(row: Record<string, unknown>): SocialFriend {
  return {
    friendshipId: asString(row.friendship_id),
    userId: asString(row.user_id),
    handle: asString(row.handle),
    displayName: asString(row.display_name),
    avatarKey: asOptionalString(row.avatar_key),
    friendsSince: asOptionalString(row.friends_since),
  };
}

function mapCachedRequestRow(row: Record<string, unknown>): SocialRequest {
  return {
    friendshipId: asString(row.friendship_id),
    direction: row.direction === "outgoing" ? "outgoing" : "incoming",
    userId: asString(row.user_id),
    handle: asString(row.handle),
    displayName: asString(row.display_name),
    avatarKey: asOptionalString(row.avatar_key),
    createdAt: asOptionalString(row.created_at),
  };
}

function mapCachedBlockedRow(row: Record<string, unknown>): BlockedUser {
  return {
    userId: asString(row.user_id),
    handle: asString(row.handle),
    displayName: asString(row.display_name),
    avatarKey: asOptionalString(row.avatar_key),
    blockedAt: asOptionalString(row.blocked_at),
  };
}

function mapCachedLeaderboardRow(row: Record<string, unknown>): LeaderboardRow {
  return {
    rank: Math.max(0, Math.round(asNumber(row.rank))),
    userId: asString(row.user_id),
    handle: asString(row.handle),
    displayName: asString(row.display_name),
    avatarKey: asOptionalString(row.avatar_key),
    value: Math.max(0, asNumber(row.value)),
    isSelf: asNumber(row.is_self) === 1,
  };
}

function leaderboardCacheKey(metric: LeaderboardMetric, period: LeaderboardPeriod): string {
  return `leaderboard:${metric}:${period}`;
}

// Owner scoping for gear mirrors account privacy: signed out only the guest
// scope (unclaimed, local-origin) is visible; signed in only that account's
// gear. undefined = unscoped (sync worker / repository tests).
function gearScope(viewer: ActivityViewer | undefined): ActivityScopeSql {
  // Unscoped repository/sync reads include pending-delete tombstones; list and
  // default queries always exclude them explicitly.
  if (!viewer) return { where: "1 = 1", params: [] };
  const owner = viewer.userId === null ? null : normalizeUuid(viewer.userId);
  if (!owner) {
    return { where: "g.deleted_at IS NULL AND g.user_id IS NULL AND g.origin = 'local'", params: [] };
  }
  return { where: "g.deleted_at IS NULL AND g.user_id = ?", params: [owner] };
}

function normalizeOwnerId(value: string): string {
  const owner = normalizeUuid(value);
  if (!owner) throw new LocalStoreValidationError("userId must be a UUID.");
  return owner;
}

// SQL fragment matching one owner scope (account uuid or the guest scope).
function gearOwnerWhere(ownerId: string | null): { where: string; params: SqliteValue[] } {
  return ownerId === null
    ? { where: "user_id IS NULL", params: [] }
    : { where: "user_id = ?", params: [ownerId] };
}

function toNullableOwner(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  return normalizeOwnerId(value);
}

function mapSyncQueueRow(row: Record<string, unknown>): SyncQueueEntry {
  const operation: SyncOperation = row.operation === "delete" ? "delete" : "upsert";
  return {
    id: asNumber(row.id),
    entityType: asString(row.entity_type),
    entityId: asString(row.entity_id),
    operation,
    payload: parseJsonObject(row.payload_json),
    attempts: asNumber(row.attempts),
    nextAttemptAt: asOptionalString(row.next_attempt_at),
    lastError: asOptionalString(row.last_error),
    createdAt: asString(row.created_at),
  };
}

interface ActivityScopeSql {
  where: string;
  params: SqliteValue[];
}

function activityScope(viewer: ActivityViewer | undefined): ActivityScopeSql {
  if (!viewer) return { where: "deleted_at IS NULL", params: [] };
  const owner = viewer.userId === null ? null : normalizeUuid(viewer.userId);
  if (!owner) {
    // Signed out (or a malformed viewer): only rides recorded on this device;
    // cloud-downloaded cache copies belonging to accounts stay hidden.
    return { where: "deleted_at IS NULL AND origin = 'local'", params: [] };
  }
  return { where: "deleted_at IS NULL AND user_id = ?", params: [owner] };
}

export interface RecordActivityOptions {
  // Main-process default is `pending` (queued for future cloud sync).
  uploadState?: ActivityUploadState;
  // Signed-in owner injecting main-process scope; renderer payloads cannot set
  // this. Omitted/null records a guest ride (claimed at the next sign-in).
  userId?: string | null;
}

// Viewer scope for History/stats reads:
//   undefined        — unscoped (sync worker / tests)
//   { userId: null } — signed out: local recordings on this device only; cloud
//                      cache copies belonging to accounts are hidden
//   { userId: uuid } — signed in: only rows owned by that account
export interface ActivityViewer {
  userId: string | null;
}

export interface SyncCounts {
  pending: number;
  failed: number;
}

export interface DueUpload {
  activity: LocalActivity;
  attempts: number;
}

export interface NextPendingUpload {
  pending: number;
  immediate: boolean;
  earliest: string | null;
}

export interface RecordUploadFailureInput {
  userId: string;
  activityId: string;
  expectedUpdatedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string;
  failed: boolean;
  nowIso?: string;
}

export interface MergeCloudResult {
  inserted: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

export interface RecordActivityResult {
  activity: LocalActivity;
  created: boolean;
}

export interface EnqueueSyncResult {
  id: number;
  created: boolean;
}

export interface GearListOptions {
  // `listGear()` returns every visible row (default first, then active, then
  // retired); pass includeRetired: false for picker-style lists.
  includeRetired?: boolean;
  // Same viewer scoping as History: omitted = unscoped (sync/repository
  // tests), { userId: null } = signed-out guest scope, { userId: uuid } = one
  // account's own gear.
  viewer?: ActivityViewer;
}

export interface GearUpsertOptions {
  // Owner for new rows (omitted/null = guest scope). On update the existing
  // owner always wins; passing a different owner is rejected.
  userId?: string | null;
  uploadState?: ActivityUploadState;
  origin?: "local" | "cloud";
  cloudUpdatedAt?: string | null;
  syncedAt?: string | null;
}

export interface DueGearUpload {
  gear: LocalGear;
  attempts: number;
}

export interface CompleteGearUploadResult {
  applied: boolean;
  firstSync: boolean;
}

export interface RecordGearUploadFailureInput {
  userId: string;
  gearId: string;
  operation: "upsert" | "delete";
  expectedUpdatedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string;
  failed: boolean;
  nowIso?: string;
}

export interface ReconcileGearDeletesResult {
  deleted: number;
}

export interface DueProfileUpload {
  profile: LocalProfile;
  attempts: number;
}

export interface SocialListCacheData {
  friends: SocialFriend[];
  incomingRequests: SocialRequest[];
  outgoingRequests: SocialRequest[];
  blocked: BlockedUser[];
}

export interface SocialStateCache extends SocialListCacheData {
  friendsUpdatedAt: string | null;
  requestsUpdatedAt: string | null;
  blockedUpdatedAt: string | null;
}

export interface LeaderboardCacheData {
  rows: LeaderboardRow[];
  fetchedAt: string | null;
}

export interface RecordProfileUploadFailureInput {
  userId: string;
  expectedUpdatedAt: string;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string;
  failed: boolean;
  nowIso?: string;
}

export type ExternalUploadProvider = "strava";

export interface ExternalUploadRecord {
  userId: string;
  activityId: string;
  provider: ExternalUploadProvider;
  status: StravaUploadState;
  attempts: number;
  nextAttemptAt: string | null;
  lastError: string | null;
  externalActivityId: string | null;
  uploadedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalUploadResult {
  record: ExternalUploadRecord;
  created: boolean;
  alreadyUploaded: boolean;
}

export interface ExternalUploadFailureInput {
  provider?: ExternalUploadProvider;
  activityId: string;
  userId: string;
  errorTag: string | null;
  nextAttemptAt: string | null;
  failed: boolean;
  nowIso?: string;
}

export interface ExternalUploadCompleteInput {
  provider?: ExternalUploadProvider;
  activityId: string;
  userId: string;
  externalActivityId: string;
  uploadedAt?: string;
  nowIso?: string;
}

export interface CloudExternalUploadLink {
  activityId: string;
  status: StravaUploadState;
  externalActivityId: string | null;
  uploadedAt: string | null;
  lastError: string | null;
  updatedAt: string | null;
}

export interface NextPendingExternalUpload {
  pending: number;
  immediate: boolean;
  earliest: string | null;
}

function normalizeUploadProvider(value: unknown): ExternalUploadProvider {
  if (value === undefined || value === null || value === "strava") return "strava";
  throw new LocalStoreValidationError("provider must be strava.");
}

function cleanUploadTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().toLowerCase().replace(/[^a-z_]+/g, "_").replace(/^_+|_+$/g, "");
  return tag.length > 0 ? tag.slice(0, 40) : null;
}

function normalizeOptionalIso(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function asUploadStatus(value: unknown): StravaUploadState {
  return value === "uploaded" || value === "failed" ? value : "pending";
}

function mapExternalUploadRow(row: Record<string, unknown>): ExternalUploadRecord {
  return {
    userId: asString(row.user_id),
    activityId: asString(row.activity_id),
    provider: "strava",
    status: asUploadStatus(row.status),
    attempts: Math.max(0, Math.round(asNumber(row.attempts))),
    nextAttemptAt: asOptionalString(row.next_attempt_at),
    lastError: asOptionalString(row.last_error),
    externalActivityId: asOptionalString(row.external_activity_id),
    uploadedAt: asOptionalString(row.uploaded_at),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

export class LocalActivityStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly nowIso: () => string = () => new Date().toISOString(),
  ) {}

  get schemaVersion(): number {
    return readUserVersion(this.db);
  }

  close(): void {
    this.db.close();
  }

  // ---- Activities ----------------------------------------------------------

  // Idempotent upsert by client-generated UUID: the first record inserts the
  // row (created = true); recording the same id again updates the summary in
  // place (created = false), keeps created_at/user_id and resets upload_state
  // to pending so an extended ride (e.g. Free Ride loop-forever) re-syncs as
  // the same activity. Never creates a duplicate row or queue entry.
  recordActivity(input: unknown, options: RecordActivityOptions = {}): RecordActivityResult {
    const normalized = normalizeActivitySummaryInput(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const activity = normalized.value;
    const uploadState = options.uploadState ?? DEFAULT_UPLOAD_STATE;
    if (
      uploadState !== "local" &&
      uploadState !== "pending" &&
      uploadState !== "synced" &&
      uploadState !== "failed"
    ) {
      throw new LocalStoreValidationError("uploadState is invalid.");
    }
    let ownerId: string | null = null;
    if (options.userId !== undefined && options.userId !== null) {
      ownerId = normalizeUuid(options.userId);
      if (!ownerId) throw new LocalStoreValidationError("userId must be a UUID or null.");
    }
    const now = this.nowIso();
    const summaryJson = JSON.stringify(activity.summary ?? {});

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare("SELECT id FROM activities WHERE id = ?")
        .get(activity.id);
      const created = !existing;
      if (created) {
        this.db
          .prepare(INSERT_ACTIVITY_SQL)
          .run(
            activity.id,
            ownerId,
            activity.startedAt,
            activity.endedAt,
            activity.durationS,
            activity.distanceM,
            activity.elevationGainM,
            activity.avgPowerW ?? null,
            activity.maxPowerW ?? null,
            activity.avgHrBpm ?? null,
            activity.maxHrBpm ?? null,
            activity.avgCadenceRpm ?? null,
            activity.maxCadenceRpm ?? null,
            activity.avgSpeedMps ?? null,
            activity.maxSpeedMps ?? null,
            activity.calories ?? null,
            activity.tssLoad ?? null,
            activity.workoutId ?? null,
            activity.workoutName ?? null,
            activity.routeId ?? null,
            activity.routeName ?? null,
            activity.gearId ?? null,
            ACTIVITY_SOURCE,
            0,
            summaryJson,
            uploadState,
            now,
            now,
            null,
            "local",
            null,
            null,
            null,
          );
      } else {
        this.db
          .prepare(UPDATE_ACTIVITY_SQL)
          .run(
            activity.startedAt,
            activity.endedAt,
            activity.durationS,
            activity.distanceM,
            activity.elevationGainM,
            activity.avgPowerW ?? null,
            activity.maxPowerW ?? null,
            activity.avgHrBpm ?? null,
            activity.maxHrBpm ?? null,
            activity.avgCadenceRpm ?? null,
            activity.maxCadenceRpm ?? null,
            activity.avgSpeedMps ?? null,
            activity.maxSpeedMps ?? null,
            activity.calories ?? null,
            activity.tssLoad ?? null,
            activity.workoutId ?? null,
            activity.workoutName ?? null,
            activity.routeId ?? null,
            activity.routeName ?? null,
            activity.gearId ?? null,
            ACTIVITY_SOURCE,
            0,
            summaryJson,
            uploadState,
            now,
            activity.id,
          );
      }

      if (uploadState === "pending") {
        this.insertSyncQueueRow({
          entityType: "activity",
          entityId: activity.id,
          operation: "upsert",
          payload: {},
          nextAttemptAt: null,
        });
      }

      const row = this.db
        .prepare(`SELECT ${ACTIVITY_COLUMNS} FROM activities WHERE id = ?`)
        .get(activity.id);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Recorded activity could not be read back.");
      return { activity: mapActivityRow(row), created };
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failures; keep the original error.
      }
      throw error;
    }
  }

  listActivities(query: ActivityListQuery = {}, viewer?: ActivityViewer): LocalActivity[] {
    const normalized = normalizeActivityListQuery(query);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const { limit, offset } = normalized.value;
    const scope = activityScope(viewer);
    const rows = this.db
      .prepare(
        `SELECT ${ACTIVITY_COLUMNS}
         FROM activities
         WHERE ${scope.where}
         ORDER BY started_at DESC, created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(...scope.params, limit, offset);
    return rows.map(mapActivityRow);
  }

  countActivities(viewer?: ActivityViewer): number {
    const scope = activityScope(viewer);
    const row = this.db
      .prepare(`SELECT COUNT(*) AS count FROM activities WHERE ${scope.where}`)
      .get(...scope.params);
    return row ? asNumber(row.count) : 0;
  }

  getActivity(id: string, viewer?: ActivityViewer): LocalActivity | null {
    const normalizedId = normalizeUuid(id);
    if (!normalizedId) return null;
    const scope = activityScope(viewer);
    const row = this.db
      .prepare(
        `SELECT ${ACTIVITY_COLUMNS}
         FROM activities
         WHERE id = ? AND ${scope.where}`,
      )
      .get(normalizedId, ...scope.params);
    return row ? mapActivityRow(row) : null;
  }

  activityStats(viewer?: ActivityViewer): ActivityStats {
    const scope = activityScope(viewer);
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS activity_count,
           COALESCE(SUM(duration_s), 0) AS total_duration_s,
           COALESCE(SUM(distance_m), 0) AS total_distance_m,
           COALESCE(SUM(elevation_gain_m), 0) AS total_elevation_gain_m,
           SUM(CASE WHEN avg_power_w IS NOT NULL THEN avg_power_w * duration_s ELSE 0 END)
             AS power_weighted_sum,
           SUM(CASE WHEN avg_power_w IS NOT NULL AND duration_s > 0 THEN duration_s ELSE 0 END)
             AS power_weight,
           SUM(CASE WHEN avg_hr_bpm IS NOT NULL THEN avg_hr_bpm * duration_s ELSE 0 END)
             AS hr_weighted_sum,
           SUM(CASE WHEN avg_hr_bpm IS NOT NULL AND duration_s > 0 THEN duration_s ELSE 0 END)
             AS hr_weight,
           MAX(max_power_w) AS max_power_w,
           SUM(calories) AS total_calories,
           SUM(tss_load) AS total_tss_load
         FROM activities
         WHERE ${scope.where}`,
      )
      .get(...scope.params);
    if (!row) {
      return {
        activityCount: 0,
        totalDurationS: 0,
        totalDistanceM: 0,
        totalElevationGainM: 0,
        avgPowerW: null,
        avgHeartRateBpm: null,
        maxPowerW: null,
        totalCalories: null,
        totalTssLoad: null,
      };
    }
    const powerWeight = asNumber(row.power_weight);
    const hrWeight = asNumber(row.hr_weight);
    return {
      activityCount: asNumber(row.activity_count),
      totalDurationS: asNumber(row.total_duration_s),
      totalDistanceM: asNumber(row.total_distance_m),
      totalElevationGainM: asNumber(row.total_elevation_gain_m),
      avgPowerW: powerWeight > 0 ? asNumber(row.power_weighted_sum) / powerWeight : null,
      avgHeartRateBpm: hrWeight > 0 ? asNumber(row.hr_weighted_sum) / hrWeight : null,
      maxPowerW: asOptionalNumber(row.max_power_w),
      totalCalories: asOptionalNumber(row.total_calories),
      totalTssLoad: asOptionalNumber(row.total_tss_load),
    };
  }

  // ---- Gear ----------------------------------------------------------------

  // Low-level validated write (repository primitive; no sync queue entries).
  // New rows default to `pending`/`local`; updates keep the existing owner,
  // origin, cloud revision and upload state unless options override them.
  // Enforces one default per owner scope, clears/reassigns the default when
  // retiring the default gear, and never lets retired gear stay default.
  upsertGear(input: unknown, options: GearUpsertOptions = {}): LocalGear {
    const normalized = normalizeGearInput(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const gear = normalized.value;
    const requestedOwner = toNullableOwner(options.userId);
    if (options.uploadState !== undefined && !isUploadState(options.uploadState)) {
      throw new LocalStoreValidationError("uploadState is invalid.");
    }
    if (options.origin !== undefined && options.origin !== "local" && options.origin !== "cloud") {
      throw new LocalStoreValidationError("origin is invalid.");
    }
    const now = this.nowIso();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findGearRow(gear.id);
      if (existing && options.userId !== undefined && existing.userId !== requestedOwner) {
        throw new LocalStoreValidationError("Gear belongs to another owner.");
      }
      const ownerId = existing ? existing.userId : requestedOwner;
      const uploadState = options.uploadState ?? existing?.uploadState ?? "pending";
      const origin = options.origin ?? existing?.origin ?? "local";
      const cloudUpdatedAt =
        options.cloudUpdatedAt !== undefined ? options.cloudUpdatedAt : existing?.cloudUpdatedAt ?? null;
      const syncedAt = options.syncedAt !== undefined ? options.syncedAt : existing?.syncedAt ?? null;
      const nowRetired = gear.retiredAt !== null;
      const wasDefault = existing?.isDefault === true;
      let isDefault = gear.isDefault && !nowRetired;
      if (isDefault) this.clearOtherDefaults(ownerId, gear.id, now);

      if (!existing) {
        this.db
          .prepare(INSERT_GEAR_SQL)
          .run(
            gear.id,
            ownerId,
            gear.name,
            gear.kind,
            gear.brand,
            gear.model,
            gear.color,
            isDefault ? 1 : 0,
            JSON.stringify(gear.appearance),
            gear.mileageM,
            gear.retiredAt,
            origin,
            uploadState,
            cloudUpdatedAt,
            syncedAt,
            null,
            now,
            now,
            null,
          );
      } else {
        if (nowRetired) isDefault = false;
        this.db
          .prepare(UPDATE_GEAR_SQL)
          .run(
            gear.name,
            gear.kind,
            gear.brand,
            gear.model,
            gear.color,
            isDefault ? 1 : 0,
            JSON.stringify(gear.appearance),
            gear.mileageM,
            gear.retiredAt,
            uploadState,
            now,
            gear.id,
          );
      }

      // Retiring (or deleting) the current default promotes the oldest active
      // gear of the same owner so new rides keep getting a default; retired
      // gear can never remain the default.
      if (existing && wasDefault && nowRetired) {
        this.promoteDefaultAfterLoss(ownerId, gear.id, now);
      }

      const row = this.selectGearRow(gear.id);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Upserted gear could not be read back.");
      return row;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // UI/service write: creates (client UUID preserved) or edits gear within the
  // viewer's scope, keeps the single-default invariant, promotes a new default
  // when the default is retired, and queues one gear upsert for cloud sync.
  saveGear(
    input: unknown,
    viewer: ActivityViewer,
    options: { uploadState?: ActivityUploadState } = {},
  ): LocalGear {
    const normalized = normalizeGearInput(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const gear = normalized.value;
    const viewerOwner = viewer.userId === null ? null : normalizeOwnerId(viewer.userId);
    if (options.uploadState !== undefined && !isUploadState(options.uploadState)) {
      throw new LocalStoreValidationError("uploadState is invalid.");
    }
    const now = this.nowIso();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findGearRow(gear.id);
      if (existing) this.requireWritableGear(existing, viewerOwner);
      const ownerId = existing ? existing.userId : viewerOwner;
      const nowRetired = gear.retiredAt !== null;
      const wasDefault = existing?.isDefault === true;
      const isDefault = gear.isDefault && !nowRetired;
      if (isDefault) this.clearOtherDefaults(ownerId, gear.id, now);

      const uploadState: ActivityUploadState = existing
        ? (options.uploadState ?? (existing.uploadState === "local" ? "local" : "pending"))
        : (options.uploadState ?? "pending");

      if (!existing) {
        this.db
          .prepare(INSERT_GEAR_SQL)
          .run(
            gear.id,
            ownerId,
            gear.name,
            gear.kind,
            gear.brand,
            gear.model,
            gear.color,
            isDefault ? 1 : 0,
            JSON.stringify(gear.appearance),
            gear.mileageM,
            gear.retiredAt,
            "local",
            uploadState,
            null,
            null,
            null,
            now,
            now,
            null,
          );
      } else {
        this.db
          .prepare(UPDATE_GEAR_SQL)
          .run(
            gear.name,
            gear.kind,
            gear.brand,
            gear.model,
            gear.color,
            isDefault ? 1 : 0,
            JSON.stringify(gear.appearance),
            existing.mileageM,
            gear.retiredAt,
            uploadState,
            now,
            gear.id,
          );
      }

      if (uploadState === "local") {
        this.deleteGearQueueRows(gear.id);
      } else {
        this.queueGearUpsert(gear.id, now);
      }

      if (existing && wasDefault && nowRetired) {
        this.promoteDefaultAfterLoss(ownerId, gear.id, now);
      }

      const row = this.selectGearRow(gear.id);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Saved gear could not be read back.");
      return row;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Makes one visible, non-retired gear item the single default of its owner
  // scope and queues it for sync (the cloud applies the switch through the
  // set_default_gear RPC so the previous cloud default is cleared atomically).
  setDefaultGear(id: string, viewer: ActivityViewer): LocalGear {
    const gearId = requireUuid(id, "gearId");
    const viewerOwner = viewer.userId === null ? null : normalizeOwnerId(viewer.userId);
    const now = this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findGearRow(gearId);
      if (!existing) throw new LocalStoreNotFoundError("Gear not found.");
      this.requireWritableGear(existing, viewerOwner);
      if (existing.retiredAt !== null) {
        throw new LocalStoreValidationError("Retired gear can't be the default.");
      }
      if (existing.isDefault) {
        const unchanged = this.selectGearRow(gearId);
        this.db.exec("COMMIT");
        if (!unchanged) throw new Error("Gear could not be read back.");
        return unchanged;
      }
      this.clearOtherDefaults(existing.userId, gearId, now);
      const uploadState = existing.uploadState === "local" ? "local" : "pending";
      this.db
        .prepare(
          `UPDATE gear SET is_default = 1, upload_state = ?, updated_at = ? WHERE id = ?`,
        )
        .run(uploadState, now, gearId);
      if (uploadState === "local") this.deleteGearQueueRows(gearId);
      else this.queueGearUpsert(gearId, now);
      const row = this.selectGearRow(gearId);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Gear could not be read back.");
      return row;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Deletes gear within the viewer's scope. Rides linked to it are unlinked
  // immediately (gear_id -> NULL, mirroring the FK ON DELETE SET NULL). Guest
  // (never-uploaded) gear is hard-deleted; account gear becomes a hidden
  // tombstone and a cloud delete is queued so other devices drop it too. If
  // the deleted item was the default, the oldest active gear is promoted.
  removeGear(id: string, viewer: ActivityViewer): { id: string } {
    const gearId = requireUuid(id, "gearId");
    const viewerOwner = viewer.userId === null ? null : normalizeOwnerId(viewer.userId);
    const now = this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.findGearRow(gearId);
      if (!existing) throw new LocalStoreNotFoundError("Gear not found.");
      this.requireWritableGear(existing, viewerOwner);

      this.db.prepare("UPDATE activities SET gear_id = NULL WHERE gear_id = ?").run(gearId);

      if (existing.userId === null) {
        // Guest gear has never left this device: remove it outright.
        this.db.prepare("DELETE FROM gear WHERE id = ?").run(gearId);
        this.deleteGearQueueRows(gearId);
      } else {
        const uploadState: ActivityUploadState = existing.uploadState === "local" ? "local" : "pending";
        this.db
          .prepare(
            `UPDATE gear SET
               is_default = 0,
               upload_state = ?,
               updated_at = ?,
               deleted_at = ?
             WHERE id = ?`,
          )
          .run(uploadState, now, now, gearId);
        if (uploadState === "local") {
          this.deleteGearQueueRows(gearId);
          this.db.prepare("DELETE FROM gear WHERE id = ?").run(gearId);
        } else {
          this.queueGearDelete(gearId, now);
        }
        if (existing.isDefault) this.promoteDefaultAfterLoss(existing.userId, gearId, now);
      }
      this.db.exec("COMMIT");
      return { id: gearId };
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  listGear(options: GearListOptions = {}): LocalGear[] {
    const includeRetired = options.includeRetired ?? true;
    const scope = gearScope(options.viewer);
    const rows = this.db
      .prepare(
        `${GEAR_SELECT_SQL}
         WHERE ${scope.where} AND g.deleted_at IS NULL AND (? = 1 OR g.retired_at IS NULL)
         ORDER BY g.is_default DESC, (g.retired_at IS NULL) DESC, g.name COLLATE NOCASE ASC, g.id ASC`,
      )
      .all(...scope.params, includeRetired ? 1 : 0);
    return rows.map(mapGearRow);
  }

  getGear(id: string, viewer?: ActivityViewer): LocalGear | null {
    const gearId = normalizeUuid(id);
    if (!gearId) return null;
    const scope = gearScope(viewer);
    const row = this.db
      .prepare(`${GEAR_SELECT_SQL} WHERE g.id = ? AND ${scope.where}`)
      .get(gearId, ...scope.params);
    return row ? mapGearRow(row) : null;
  }

  // Default gear for new rides in one viewer scope (active, non-deleted).
  getDefaultGear(viewer: ActivityViewer): LocalGear | null {
    const scope = gearScope(viewer);
    const row = this.db
      .prepare(
        `${GEAR_SELECT_SQL}
         WHERE ${scope.where} AND g.is_default = 1 AND g.retired_at IS NULL
           AND g.deleted_at IS NULL
         LIMIT 1`,
      )
      .get(...scope.params);
    return row ? mapGearRow(row) : null;
  }

  private findGearRow(id: string): LocalGear | null {
    const row = this.db
      .prepare(`SELECT ${GEAR_RAW_COLUMNS} FROM gear WHERE id = ?`)
      .get(id);
    return row ? mapGearRow(row) : null;
  }

  private selectGearRow(id: string): LocalGear | null {
    const row = this.db.prepare(`${GEAR_SELECT_SQL} WHERE g.id = ?`).get(id);
    return row ? mapGearRow(row) : null;
  }

  private requireWritableGear(existing: LocalGear, viewerOwner: string | null): void {
    if (existing.deletedAt !== null) throw new LocalStoreNotFoundError("Gear not found.");
    if (viewerOwner === null) {
      if (existing.userId !== null || existing.origin !== "local") {
        throw new LocalStoreNotFoundError("Gear not found.");
      }
      return;
    }
    if (existing.userId !== viewerOwner) throw new LocalStoreNotFoundError("Gear not found.");
  }

  private clearOtherDefaults(ownerId: string | null, keepId: string, now: string): void {
    const owner = gearOwnerWhere(ownerId);
    this.db
      .prepare(
        `UPDATE gear SET is_default = 0, updated_at = ?
         WHERE ${owner.where} AND is_default = 1 AND id <> ?`,
      )
      .run(now, ...owner.params, keepId);
  }

  // Promotes the oldest active gear of the owner scope to default after the
  // previous default was retired/deleted, marking it dirty for cloud sync.
  private promoteDefaultAfterLoss(ownerId: string | null, lostId: string, now: string): string | null {
    const owner = gearOwnerWhere(ownerId);
    const candidate = this.db
      .prepare(
        `SELECT id, upload_state FROM gear
         WHERE ${owner.where} AND retired_at IS NULL AND deleted_at IS NULL AND id <> ?
         ORDER BY created_at ASC, id ASC
         LIMIT 1`,
      )
      .get(...owner.params, lostId);
    if (!candidate) return null;
    const promotedId = asString(candidate.id);
    const uploadState = asString(candidate.upload_state) === "local" ? "local" : "pending";
    this.db
      .prepare("UPDATE gear SET is_default = 1, upload_state = ?, updated_at = ? WHERE id = ?")
      .run(uploadState, now, promotedId);
    if (uploadState !== "local") this.queueGearUpsert(promotedId, now);
    return promotedId;
  }

  private queueGearUpsert(gearId: string, now: string): void {
    this.db
      .prepare(
        "DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ? AND operation = 'delete'",
      )
      .run(gearId);
    this.db.prepare(INSERT_GEAR_QUEUE_SQL).run(gearId, "upsert", now);
  }

  private queueGearDelete(gearId: string, now: string): void {
    this.db
      .prepare(
        "DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ? AND operation = 'upsert'",
      )
      .run(gearId);
    this.db.prepare(INSERT_GEAR_QUEUE_SQL).run(gearId, "delete", now);
  }

  private deleteGearQueueRows(gearId: string): void {
    this.db
      .prepare("DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ?")
      .run(gearId);
  }

  // ---- Rider profile (Step 7) ----------------------------------------------

  getProfile(viewer: ActivityViewer): LocalProfile | null {
    const scope = profileScopeId(viewer);
    const row = this.db
      .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
      .get(scope);
    return row ? mapProfileRow(row) : null;
  }

  // UI/service write for the viewer's own scope: guest writes stay local
  // (`upload_state='local'`); account writes mark the row pending and queue
  // exactly one profile upsert. Partial payloads merge over the existing row
  // (or preference defaults), so callers can update appearance or rider fields
  // independently. No-op writes (identical fields) do not touch sync state.
  saveProfile(input: unknown, viewer: ActivityViewer): LocalProfile {
    const normalized = normalizeProfilePatch(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const scope = profileScopeId(viewer);
    const owner = scope === PROFILE_GUEST_SCOPE ? null : scope;
    const now = this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existingRow = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(scope);
      const existing = existingRow ? mapProfileRow(existingRow) : null;
      const base = existing ? profileFieldsOf(existing) : DEFAULT_PROFILE_FIELDS;
      const fields: NormalizedProfileFields = { ...base, ...normalized.patch };
      if (existing && profileFieldsEqual(profileFieldsOf(existing), fields)) {
        this.db.exec("COMMIT");
        return existing;
      }
      const uploadState: ActivityUploadState = owner === null ? "local" : "pending";
      const appearanceJson = JSON.stringify(normalizeAppearance(fields.appearance));
      if (!existing) {
        this.db
          .prepare(INSERT_PROFILE_SQL)
          .run(
            scope,
            owner,
            fields.handle,
            fields.displayName,
            null,
            fields.weightKg,
            fields.ftpW,
            fields.units,
            fields.visibility,
            fields.leaderboardOptOut ? 1 : 0,
            appearanceJson,
            "local",
            uploadState,
            null,
            null,
            null,
            now,
            now,
          );
      } else {
        this.db
          .prepare(UPDATE_PROFILE_SQL)
          .run(
            fields.handle,
            fields.displayName,
            fields.weightKg,
            fields.ftpW,
            fields.units,
            fields.visibility,
            fields.leaderboardOptOut ? 1 : 0,
            appearanceJson,
            uploadState,
            now,
            scope,
          );
      }
      if (owner !== null) {
        this.db.prepare(INSERT_PROFILE_QUEUE_SQL).run(owner, now);
      } else {
        // New guest edits become claimable by the next account that signs in.
        this.db
          .prepare("UPDATE rider_profiles SET claimed_at = NULL WHERE scope = ?")
          .run(scope);
      }
      const row = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(scope);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Saved profile could not be read back.");
      return mapProfileRow(row);
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Claims a guest profile whose values differ from preferences defaults for
  // the next signed-in account when that account has no local profile row yet.
  // The guest row stays on the device (marked claimed) for signed-out use and
  // is never claimed a second time; existing account rows/cloud cache are
  // never overwritten. Returns the claimed account profile or null.
  claimGuestProfileForUser(
    userId: string,
    claimedAt: string = this.nowIso(),
  ): LocalProfile | null {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const accountRow = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(owner);
      if (accountRow) {
        this.db.exec("COMMIT");
        return null;
      }
      const guestRow = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(PROFILE_GUEST_SCOPE);
      if (!guestRow) {
        this.db.exec("COMMIT");
        return null;
      }
      const guest = mapProfileRow(guestRow);
      if (guest.claimedAt !== null || !guestProfileHasLocalEdits(guest)) {
        this.db.exec("COMMIT");
        return null;
      }
      this.db
        .prepare(INSERT_PROFILE_SQL)
        .run(
          owner,
          owner,
          guest.handle,
          guest.displayName,
          guest.avatarKey,
          guest.weightKg,
          guest.ftpW,
          guest.units,
          guest.visibility,
          guest.leaderboardOptOut ? 1 : 0,
          JSON.stringify(guest.appearance),
          "local",
          "pending",
          null,
          null,
          claimedAt,
          claimedAt,
          claimedAt,
        );
      this.db
        .prepare("UPDATE rider_profiles SET claimed_at = ? WHERE scope = ?")
        .run(claimedAt, PROFILE_GUEST_SCOPE);
      this.db.prepare(INSERT_PROFILE_QUEUE_SQL).run(owner, claimedAt);
      const row = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(owner);
      this.db.exec("COMMIT");
      return row ? mapProfileRow(row) : null;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  profileSyncCountsForUser(userId: string): SyncCounts {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN upload_state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM rider_profiles
         WHERE scope = ?`,
      )
      .get(owner);
    return { pending: row ? asNumber(row.pending) : 0, failed: row ? asNumber(row.failed) : 0 };
  }

  // Guest profiles are device-local until claimed on sign-in; nothing is
  // queued while signed out.
  profileSyncCountsForGuest(): SyncCounts {
    return { pending: 0, failed: 0 };
  }

  listDueProfileUpload(userId: string, nowIso: string): DueProfileUpload | null {
    const owner = requireUuid(userId, "userId");
    const nowMs = Date.parse(nowIso);
    const now = Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : nowIso;
    const row = this.db
      .prepare(
        `SELECT COALESCE(q.attempts, 0) AS attempts
         FROM rider_profiles p
         LEFT JOIN sync_queue q
           ON q.entity_type = 'profile' AND q.entity_id = p.scope
          AND q.operation = 'upsert'
         WHERE p.scope = ? AND p.upload_state = 'pending'
           AND (q.id IS NULL OR q.next_attempt_at IS NULL OR q.next_attempt_at <= ?)
         LIMIT 1`,
      )
      .get(owner, now);
    if (!row) return null;
    const profile = this.getProfile({ userId: owner });
    return profile ? { profile, attempts: asNumber(row.attempts) } : null;
  }

  completeProfileUpload(
    userId: string,
    expectedUpdatedAt: string,
    syncedAt: string,
    cloudUpdatedAt: string | null,
  ): boolean {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(owner);
      if (!row) {
        this.deleteProfileQueueRow(owner);
        this.db.exec("COMMIT");
        return false;
      }
      const profile = mapProfileRow(row);
      if (profile.uploadState === "pending" && profile.updatedAt === expectedUpdatedAt) {
        this.db
          .prepare(
            `UPDATE rider_profiles SET
               upload_state = 'synced',
               synced_at = ?,
               cloud_updated_at = COALESCE(?, cloud_updated_at)
             WHERE scope = ?`,
          )
          .run(syncedAt, cloudUpdatedAt, owner);
        this.deleteProfileQueueRow(owner);
        this.db.exec("COMMIT");
        return true;
      }
      if (profile.uploadState === "pending") {
        this.resetProfileQueueRow(owner);
        this.db.exec("COMMIT");
        return false;
      }
      if (profile.uploadState === "synced" || profile.uploadState === "local") {
        this.deleteProfileQueueRow(owner);
      }
      this.db.exec("COMMIT");
      return false;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  recordProfileUploadFailure(
    input: RecordProfileUploadFailureInput,
  ): "recorded" | "superseded" | "ignored" {
    const owner = requireUuid(input.userId, "userId");
    const now = input.nowIso ?? this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(owner);
      if (!row) {
        this.deleteProfileQueueRow(owner);
        this.db.exec("COMMIT");
        return "ignored";
      }
      const profile = mapProfileRow(row);
      if (profile.uploadState === "pending" && profile.updatedAt === input.expectedUpdatedAt) {
        this.db
          .prepare(
            `INSERT INTO sync_queue
               (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
             VALUES ('profile', ?, 'upsert', '{}', ?, ?, ?, ?)
             ON CONFLICT(entity_type, entity_id, operation) DO UPDATE SET
               attempts = excluded.attempts,
               next_attempt_at = excluded.next_attempt_at,
               last_error = excluded.last_error`,
          )
          .run(
            owner,
            Math.max(0, Math.floor(input.attempts)),
            input.nextAttemptAt,
            input.lastError,
            now,
          );
        if (input.failed) {
          this.db
            .prepare(
              "UPDATE rider_profiles SET upload_state = 'failed' WHERE scope = ? AND upload_state = 'pending'",
            )
            .run(owner);
        }
        this.db.exec("COMMIT");
        return "recorded";
      }
      if (profile.uploadState === "pending") {
        this.resetProfileQueueRow(owner);
        this.db.exec("COMMIT");
        return "superseded";
      }
      this.db.exec("COMMIT");
      return "ignored";
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  resetFailedProfileForUser(userId: string, nowIso: string = this.nowIso()): number {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const revived = this.db
        .prepare(
          "UPDATE rider_profiles SET upload_state = 'pending' WHERE scope = ? AND upload_state = 'failed'",
        )
        .run(owner);
      this.db
        .prepare(
          `INSERT INTO sync_queue
             (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
           SELECT 'profile', scope, 'upsert', '{}', 0, NULL, NULL, ?
           FROM rider_profiles
           WHERE scope = ? AND upload_state = 'pending'
           ON CONFLICT(entity_type, entity_id, operation) DO NOTHING`,
        )
        .run(nowIso, owner);
      this.db
        .prepare(
          `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
           WHERE entity_type = 'profile' AND entity_id = ?`,
        )
        .run(owner);
      this.db.exec("COMMIT");
      return revived.changes;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  cleanupProfileSyncQueue(): number {
    const result = this.db
      .prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = 'profile'
           AND NOT EXISTS (
             SELECT 1 FROM rider_profiles p
             WHERE p.scope = sync_queue.entity_id
               AND p.upload_state IN ('pending', 'failed')
           )`,
      )
      .run();
    return result.changes;
  }

  nextPendingProfileUpload(userId: string): NextPendingUpload {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS pending,
           COALESCE(SUM(CASE WHEN q.id IS NULL OR q.next_attempt_at IS NULL THEN 1 ELSE 0 END), 0)
             AS immediate_count,
           MIN(CASE WHEN q.id IS NOT NULL AND q.next_attempt_at IS NOT NULL
                    THEN q.next_attempt_at END) AS earliest
         FROM rider_profiles p
         LEFT JOIN sync_queue q
           ON q.entity_type = 'profile' AND q.entity_id = p.scope
          AND q.operation = 'upsert'
         WHERE p.scope = ? AND p.upload_state = 'pending'`,
      )
      .get(owner);
    const pending = row ? asNumber(row.pending) : 0;
    return {
      pending,
      immediate: row ? asNumber(row.immediate_count) > 0 : false,
      earliest: row ? asOptionalString(row.earliest) : null,
    };
  }

  // Idempotent cloud -> local profile merge (see decideProfileMerge()). Never
  // enqueues uploads and never clobbers dirty pending/failed local edits.
  mergeCloudProfile(
    userId: string,
    incoming: MappedCloudProfile,
    syncedAt: string = this.nowIso(),
  ): MergeCloudResult {
    const owner = requireUuid(userId, "userId");
    const result: MergeCloudResult = { inserted: 0, updated: 0, unchanged: 0, skipped: 0 };
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare(`SELECT ${PROFILE_RAW_COLUMNS} FROM rider_profiles WHERE scope = ?`)
        .get(owner);
      const existing = row ? mapProfileRow(row) : null;
      const decision = decideProfileMerge(
        existing
          ? {
              userId: existing.userId,
              uploadState: existing.uploadState,
              cloudUpdatedAt: existing.cloudUpdatedAt,
            }
          : null,
        { cloudUpdatedAt: incoming.cloudUpdatedAt },
        owner,
      );
      if (decision.action === "skip") {
        result.skipped += 1;
        this.db.exec("COMMIT");
        return result;
      }
      if (decision.action === "noop") {
        result.unchanged += 1;
        this.db.exec("COMMIT");
        return result;
      }
      const appearanceJson = JSON.stringify(normalizeAppearance(incoming.appearance));
      if (decision.action === "insert") {
        this.db
          .prepare(INSERT_PROFILE_SQL)
          .run(
            owner,
            owner,
            incoming.handle,
            incoming.displayName,
            incoming.avatarKey,
            incoming.weightKg,
            incoming.ftpW,
            incoming.units,
            incoming.visibility,
            incoming.leaderboardOptOut ? 1 : 0,
            appearanceJson,
            "cloud",
            "synced",
            incoming.cloudUpdatedAt,
            syncedAt,
            null,
            incoming.createdAt,
            incoming.cloudUpdatedAt,
          );
        this.deleteProfileQueueRow(owner);
        result.inserted += 1;
      } else {
        this.db
          .prepare(
            `UPDATE rider_profiles SET
               handle = ?,
               display_name = ?,
               avatar_key = ?,
               weight_kg = ?,
               ftp_w = ?,
               units = ?,
               visibility = ?,
               leaderboard_opt_out = ?,
               appearance_json = ?,
               upload_state = 'synced',
               cloud_updated_at = ?,
               synced_at = ?
             WHERE scope = ? AND upload_state NOT IN ('pending', 'failed')`,
          )
          .run(
            incoming.handle,
            incoming.displayName,
            incoming.avatarKey,
            incoming.weightKg,
            incoming.ftpW,
            incoming.units,
            incoming.visibility,
            incoming.leaderboardOptOut ? 1 : 0,
            appearanceJson,
            incoming.cloudUpdatedAt,
            syncedAt,
            owner,
          );
        this.deleteProfileQueueRow(owner);
        result.updated += 1;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return result;
  }

  private deleteProfileQueueRow(userId: string): void {
    this.db
      .prepare(
        "DELETE FROM sync_queue WHERE entity_type = 'profile' AND entity_id = ? AND operation = 'upsert'",
      )
      .run(userId);
  }

  private resetProfileQueueRow(userId: string): void {
    this.db
      .prepare(
        `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
         WHERE entity_type = 'profile' AND entity_id = ? AND operation = 'upsert'`,
      )
      .run(userId);
  }

  // ---- Sync queue ----------------------------------------------------------

  enqueueSync(input: unknown): EnqueueSyncResult {
    const normalized = normalizeSyncQueueInput(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    return this.insertSyncQueueRow(normalized.value);
  }

  listSyncQueue(): SyncQueueEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, entity_type, entity_id, operation, payload_json, attempts,
                next_attempt_at, last_error, created_at
         FROM sync_queue
         ORDER BY id ASC`,
      )
      .all();
    return rows.map(mapSyncQueueRow);
  }

  // ---- Cloud sync support (Step 5) -----------------------------------------

  // Claims every unowned guest ride (user_id NULL) for the signed-in account:
  // pins user_id + claimed_at and makes sure pending rows have one upsert queue
  // entry. Already-owned rows, cloud cache rows and other accounts' rides are
  // never touched. Returns the claimed activity ids.
  claimGuestActivitiesForUser(
    userId: string,
    claimedAt: string = this.nowIso(),
  ): string[] {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db
        .prepare(
          "SELECT id FROM activities WHERE user_id IS NULL AND deleted_at IS NULL ORDER BY id ASC",
        )
        .all();
      const ids = rows.map((row) => asString(row.id));
      if (ids.length > 0) {
        this.db
          .prepare(
            "UPDATE activities SET user_id = ?, claimed_at = ? WHERE user_id IS NULL AND deleted_at IS NULL",
          )
          .run(owner, claimedAt);
        const ensureQueue = this.db.prepare(
          `INSERT INTO sync_queue
             (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
           VALUES ('activity', ?, 'upsert', '{}', 0, NULL, NULL, ?)
           ON CONFLICT(entity_type, entity_id, operation) DO NOTHING`,
        );
        for (const id of ids) {
          const row = this.db
            .prepare("SELECT upload_state FROM activities WHERE id = ?")
            .get(id);
          if (row && asString(row.upload_state) === "pending") {
            ensureQueue.run(id, claimedAt);
          }
        }
      }
      this.db.exec("COMMIT");
      return ids;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  syncCountsForUser(userId: string): SyncCounts {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN upload_state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM activities
         WHERE user_id = ? AND deleted_at IS NULL`,
      )
      .get(owner);
    return { pending: row ? asNumber(row.pending) : 0, failed: row ? asNumber(row.failed) : 0 };
  }

  // Guest rides that will be claimed + uploaded at the next sign-in.
  syncCountsForGuest(): SyncCounts {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN upload_state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM activities
         WHERE user_id IS NULL AND deleted_at IS NULL AND origin = 'local'`,
      )
      .get();
    return { pending: row ? asNumber(row.pending) : 0, failed: row ? asNumber(row.failed) : 0 };
  }

  latestSyncedAt(userId: string): string | null {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT MAX(synced_at) AS at FROM activities
         WHERE user_id = ? AND deleted_at IS NULL AND synced_at IS NOT NULL`,
      )
      .get(owner);
    return row ? asOptionalString(row.at) : null;
  }

  // Queue rows due for upload for one owner: pending rides whose queue entry is
  // missing, has no next_attempt_at, or whose backoff has elapsed. `local`,
  // `synced`, `failed`, deleted and other accounts' rows are never returned.
  listDueUploads(userId: string, nowIso: string, limit: number): DueUpload[] {
    const owner = requireUuid(userId, "userId");
    const nowMs = Date.parse(nowIso);
    const now = Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : nowIso;
    const capped = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 1));
    const rows = this.db
      .prepare(
        `SELECT a.id AS id, COALESCE(q.attempts, 0) AS attempts
         FROM activities a
         LEFT JOIN sync_queue q
           ON q.entity_type = 'activity' AND q.entity_id = a.id AND q.operation = 'upsert'
         WHERE a.user_id = ? AND a.deleted_at IS NULL AND a.upload_state = 'pending'
           AND (q.id IS NULL OR q.next_attempt_at IS NULL OR q.next_attempt_at <= ?)
         ORDER BY a.started_at ASC, a.id ASC
         LIMIT ?`,
      )
      .all(owner, now, capped);
    const due: DueUpload[] = [];
    for (const row of rows) {
      const activity = this.getActivity(asString(row.id));
      if (activity) due.push({ activity, attempts: asNumber(row.attempts) });
    }
    return due;
  }

  nextPendingUpload(userId: string): NextPendingUpload {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS pending,
           COALESCE(SUM(CASE WHEN q.id IS NULL OR q.next_attempt_at IS NULL THEN 1 ELSE 0 END), 0)
             AS immediate_count,
           MIN(CASE WHEN q.id IS NOT NULL AND q.next_attempt_at IS NOT NULL
                    THEN q.next_attempt_at END) AS earliest
         FROM activities a
         LEFT JOIN sync_queue q
           ON q.entity_type = 'activity' AND q.entity_id = a.id AND q.operation = 'upsert'
         WHERE a.user_id = ? AND a.deleted_at IS NULL AND a.upload_state = 'pending'`,
      )
      .get(owner);
    const pending = row ? asNumber(row.pending) : 0;
    const immediate = row ? asNumber(row.immediate_count) > 0 : false;
    return {
      pending,
      immediate,
      earliest: row ? asOptionalString(row.earliest) : null,
    };
  }

  // Marks a ride synced only while it is still the exact local version that
  // was uploaded (guards against a re-record while the upload was in flight).
  completeActivityUpload(
    userId: string,
    activityId: string,
    expectedUpdatedAt: string,
    syncedAt: string,
    cloudUpdatedAt: string | null,
  ): boolean {
    const owner = requireUuid(userId, "userId");
    const id = requireUuid(activityId, "activityId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT user_id, upload_state, updated_at, deleted_at FROM activities WHERE id = ?")
        .get(id);
      if (!row) {
        this.deleteActivityQueueRow(id);
        this.db.exec("COMMIT");
        return false;
      }
      if (asOptionalString(row.user_id) !== owner) {
        this.db.exec("COMMIT");
        return false;
      }
      const state = asString(row.upload_state);
      if (asOptionalString(row.deleted_at) !== null) {
        this.deleteActivityQueueRow(id);
        this.db.exec("COMMIT");
        return false;
      }
      if (state === "pending" && asString(row.updated_at) === expectedUpdatedAt) {
        this.db
          .prepare(
            `UPDATE activities SET
               upload_state = 'synced',
               synced_at = ?,
               cloud_updated_at = COALESCE(?, cloud_updated_at)
             WHERE id = ? AND user_id = ?`,
          )
          .run(syncedAt, cloudUpdatedAt, id, owner);
        this.deleteActivityQueueRow(id);
        this.db.exec("COMMIT");
        return true;
      }
      if (state === "pending") {
        // Re-recorded while uploading: keep pending, reset retry budget and let
        // the caller run another pass with the newer local version.
        this.resetActivityQueueRow(id);
        this.db.exec("COMMIT");
        return false;
      }
      if (state === "synced" || state === "local") this.deleteActivityQueueRow(id);
      this.db.exec("COMMIT");
      return false;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  recordUploadFailure(input: RecordUploadFailureInput): "recorded" | "superseded" | "ignored" {
    const owner = requireUuid(input.userId, "userId");
    const id = requireUuid(input.activityId, "activityId");
    const now = input.nowIso ?? this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.db
        .prepare("SELECT user_id, upload_state, updated_at, deleted_at FROM activities WHERE id = ?")
        .get(id);
      if (!row) {
        this.deleteActivityQueueRow(id);
        this.db.exec("COMMIT");
        return "ignored";
      }
      if (asOptionalString(row.user_id) !== owner) {
        this.db.exec("COMMIT");
        return "ignored";
      }
      const state = asString(row.upload_state);
      if (asOptionalString(row.deleted_at) !== null) {
        this.deleteActivityQueueRow(id);
        this.db.exec("COMMIT");
        return "ignored";
      }
      if (state === "pending" && asString(row.updated_at) === input.expectedUpdatedAt) {
        this.db
          .prepare(
            `INSERT INTO sync_queue
               (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
             VALUES ('activity', ?, 'upsert', '{}', ?, ?, ?, ?)
             ON CONFLICT(entity_type, entity_id, operation) DO UPDATE SET
               attempts = excluded.attempts,
               next_attempt_at = excluded.next_attempt_at,
               last_error = excluded.last_error`,
          )
          .run(id, Math.max(0, Math.floor(input.attempts)), input.nextAttemptAt, input.lastError, now);
        if (input.failed) {
          this.db
            .prepare(
              "UPDATE activities SET upload_state = 'failed' WHERE id = ? AND user_id = ? AND upload_state = 'pending'",
            )
            .run(id, owner);
        }
        this.db.exec("COMMIT");
        return "recorded";
      }
      if (state === "pending") {
        this.resetActivityQueueRow(id);
        this.db.exec("COMMIT");
        return "superseded";
      }
      this.db.exec("COMMIT");
      return "ignored";
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Manual "Sync now": turns failed rides back into pending and clears the
  // retry budget/backoff for every pending ride of this owner so they upload
  // immediately. Returns how many failed rides were revived.
  resetFailedUploadsForUser(userId: string, nowIso: string = this.nowIso()): number {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const revived = this.db
        .prepare(
          "UPDATE activities SET upload_state = 'pending' WHERE user_id = ? AND upload_state = 'failed' AND deleted_at IS NULL",
        )
        .run(owner);
      this.db
        .prepare(
          `INSERT INTO sync_queue
             (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
           SELECT 'activity', a.id, 'upsert', '{}', 0, NULL, NULL, ?
           FROM activities a
           WHERE a.user_id = ? AND a.upload_state = 'pending' AND a.deleted_at IS NULL
           ON CONFLICT(entity_type, entity_id, operation) DO NOTHING`,
        )
        .run(nowIso, owner);
      this.db
        .prepare(
          `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
           WHERE entity_type = 'activity' AND operation = 'upsert'
             AND entity_id IN (
               SELECT id FROM activities
               WHERE user_id = ? AND upload_state = 'pending' AND deleted_at IS NULL
             )`,
        )
        .run(owner);
      this.db.exec("COMMIT");
      return revived.changes;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Removes activity outbox rows that no longer correspond to an uploadable
  // local ride (missing, soft-deleted, synced or deliberately local).
  cleanupSyncQueue(): number {
    const result = this.db
      .prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = 'activity' AND operation = 'upsert'
           AND NOT EXISTS (
             SELECT 1 FROM activities a
             WHERE a.id = sync_queue.entity_id
               AND a.deleted_at IS NULL
               AND a.upload_state IN ('pending', 'failed')
           )`,
      )
      .run();
    return result.changes;
  }

  hasGear(id: string): boolean {
    const normalized = normalizeUuid(id);
    if (!normalized) return false;
    const row = this.db
      .prepare("SELECT 1 AS found FROM gear WHERE id = ? AND deleted_at IS NULL")
      .get(normalized);
    return row !== undefined;
  }

  // Ownership-scoped gear existence check used when merging cloud rides:
  // a ride may only link to gear owned by the same account.
  hasGearForOwner(id: string, userId: string): boolean {
    const normalized = normalizeUuid(id);
    const owner = normalizeUuid(userId);
    if (!normalized || !owner) return false;
    const row = this.db
      .prepare("SELECT 1 AS found FROM gear WHERE id = ? AND user_id = ? AND deleted_at IS NULL")
      .get(normalized, owner);
    return row !== undefined;
  }

  // ---- Gear cloud sync support (Step 6) -------------------------------------

  // Claims every unowned guest gear item (user_id NULL, local origin) for the
  // signed-in account: pins user_id + claimed_at and keeps one pending upsert
  // queue entry per pending item. If the account already has a default gear,
  // claimed guest defaults are demoted so the per-owner single-default
  // invariant holds (the account's existing default wins). Already-owned gear,
  // another account's rows and cloud cache rows are never touched.
  claimGuestGearForUser(userId: string, claimedAt: string = this.nowIso()): string[] {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db
        .prepare(
          `SELECT id FROM gear
           WHERE user_id IS NULL AND origin = 'local' AND deleted_at IS NULL
           ORDER BY id ASC`,
        )
        .all();
      const ids = rows.map((row) => asString(row.id));
      if (ids.length > 0) {
        const existingDefault = this.db
          .prepare("SELECT 1 AS found FROM gear WHERE user_id = ? AND is_default = 1 AND deleted_at IS NULL")
          .get(owner);
        if (existingDefault) {
          this.db
            .prepare("UPDATE gear SET is_default = 0, updated_at = ? WHERE user_id IS NULL AND is_default = 1")
            .run(claimedAt);
        }
        this.db
          .prepare(
            `UPDATE gear SET user_id = ?, claimed_at = ?
             WHERE user_id IS NULL AND origin = 'local' AND deleted_at IS NULL`,
          )
          .run(owner, claimedAt);
        for (const id of ids) {
          const row = this.db.prepare("SELECT upload_state FROM gear WHERE id = ?").get(id);
          if (row && asString(row.upload_state) === "pending") {
            this.insertGearQueueRow(id, "upsert", claimedAt);
          }
        }
      }
      this.db.exec("COMMIT");
      return ids;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  gearSyncCountsForUser(userId: string): SyncCounts {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN upload_state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM gear
         WHERE user_id = ?`,
      )
      .get(owner);
    return { pending: row ? asNumber(row.pending) : 0, failed: row ? asNumber(row.failed) : 0 };
  }

  // Guest gear that will be claimed + uploaded at the next sign-in.
  gearSyncCountsForGuest(): SyncCounts {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN upload_state = 'pending' THEN 1 ELSE 0 END), 0) AS pending,
           COALESCE(SUM(CASE WHEN upload_state = 'failed' THEN 1 ELSE 0 END), 0) AS failed
         FROM gear
         WHERE user_id IS NULL AND origin = 'local' AND deleted_at IS NULL`,
      )
      .get();
    return { pending: row ? asNumber(row.pending) : 0, failed: row ? asNumber(row.failed) : 0 };
  }

  // Pending gear deletes (tombstones) due for the owner, oldest first.
  listDueGearDeletes(userId: string, nowIso: string, limit: number): DueGearUpload[] {
    return this.listDueGear(userId, nowIso, limit, "delete");
  }

  // Pending gear upserts due for the owner, oldest change first.
  listDueGearUpserts(userId: string, nowIso: string, limit: number): DueGearUpload[] {
    return this.listDueGear(userId, nowIso, limit, "upsert");
  }

  private listDueGear(
    userId: string,
    nowIso: string,
    limit: number,
    operation: "upsert" | "delete",
  ): DueGearUpload[] {
    const owner = requireUuid(userId, "userId");
    const nowMs = Date.parse(nowIso);
    const now = Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : nowIso;
    const capped = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 1));
    const tombstone = operation === "delete" ? "IS NOT NULL" : "IS NULL";
    const rows = this.db
      .prepare(
        `SELECT g.id AS id, COALESCE(q.attempts, 0) AS attempts
         FROM gear g
         LEFT JOIN sync_queue q
           ON q.entity_type = 'gear' AND q.entity_id = g.id AND q.operation = ?
         WHERE g.user_id = ? AND g.deleted_at ${tombstone} AND g.upload_state = 'pending'
           AND (q.id IS NULL OR q.next_attempt_at IS NULL OR q.next_attempt_at <= ?)
         ORDER BY g.updated_at ASC, g.id ASC
         LIMIT ?`,
      )
      .all(operation, owner, now, capped);
    const due: DueGearUpload[] = [];
    for (const row of rows) {
      const gear = this.selectGearRow(asString(row.id));
      if (gear) due.push({ gear, attempts: asNumber(row.attempts) });
    }
    return due;
  }

  // Marks a gear upload synced only while it is still the exact local version
  // that was uploaded. `firstSync` is true when this was the gear's first
  // successful upload (callers then backfill linked rides' cloud gear_id).
  completeGearUpload(
    userId: string,
    gearId: string,
    expectedUpdatedAt: string,
    syncedAt: string,
    cloudUpdatedAt: string | null,
  ): CompleteGearUploadResult {
    const owner = requireUuid(userId, "userId");
    const id = requireUuid(gearId, "gearId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.findGearRow(id);
      if (!row) {
        this.deleteGearQueueRows(id);
        this.db.exec("COMMIT");
        return { applied: false, firstSync: false };
      }
      if (row.userId !== owner) {
        this.db.exec("COMMIT");
        return { applied: false, firstSync: false };
      }
      if (row.deletedAt !== null) {
        // Deleted while uploading: the tombstone's delete queue row takes over.
        this.db
          .prepare(
            "DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ? AND operation = 'upsert'",
          )
          .run(id);
        this.db.exec("COMMIT");
        return { applied: false, firstSync: false };
      }
      const firstSync = row.cloudUpdatedAt === null;
      if (row.uploadState === "pending" && row.updatedAt === expectedUpdatedAt) {
        this.db
          .prepare(
            `UPDATE gear SET
               upload_state = 'synced',
               synced_at = ?,
               cloud_updated_at = COALESCE(?, cloud_updated_at)
             WHERE id = ? AND user_id = ?`,
          )
          .run(syncedAt, cloudUpdatedAt, id, owner);
        this.db
          .prepare(
            "DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ? AND operation = 'upsert'",
          )
          .run(id);
        this.db.exec("COMMIT");
        return { applied: true, firstSync };
      }
      if (row.uploadState === "pending") {
        // Edited while uploading: keep pending, reset backoff and let the
        // caller run another pass with the newer local version.
        this.resetGearQueueRow(id, "upsert");
        this.db.exec("COMMIT");
        return { applied: false, firstSync };
      }
      if (row.uploadState === "synced" || row.uploadState === "local") {
        this.db
          .prepare(
            "DELETE FROM sync_queue WHERE entity_type = 'gear' AND entity_id = ? AND operation = 'upsert'",
          )
          .run(id);
      }
      this.db.exec("COMMIT");
      return { applied: false, firstSync };
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  recordGearUploadFailure(
    input: RecordGearUploadFailureInput,
  ): "recorded" | "superseded" | "ignored" {
    const owner = requireUuid(input.userId, "userId");
    const id = requireUuid(input.gearId, "gearId");
    const now = input.nowIso ?? this.nowIso();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.findGearRow(id);
      if (!row) {
        this.deleteGearQueueRows(id);
        this.db.exec("COMMIT");
        return "ignored";
      }
      if (row.userId !== owner) {
        this.db.exec("COMMIT");
        return "ignored";
      }
      const deleted = row.deletedAt !== null;
      if ((input.operation === "delete") !== deleted) {
        this.db.exec("COMMIT");
        return "ignored";
      }
      const rowUpdatedAt = row.updatedAt;
      if (row.uploadState === "pending" && rowUpdatedAt === input.expectedUpdatedAt) {
        this.db
          .prepare(
            `INSERT INTO sync_queue
               (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
             VALUES ('gear', ?, ?, '{}', ?, ?, ?, ?)
             ON CONFLICT(entity_type, entity_id, operation) DO UPDATE SET
               attempts = excluded.attempts,
               next_attempt_at = excluded.next_attempt_at,
               last_error = excluded.last_error`,
          )
          .run(
            id,
            input.operation,
            Math.max(0, Math.floor(input.attempts)),
            input.nextAttemptAt,
            input.lastError,
            now,
          );
        if (input.failed) {
          this.db
            .prepare(
              "UPDATE gear SET upload_state = 'failed' WHERE id = ? AND user_id = ? AND upload_state = 'pending'",
            )
            .run(id, owner);
        }
        this.db.exec("COMMIT");
        return "recorded";
      }
      if (row.uploadState === "pending") {
        this.resetGearQueueRow(id, input.operation);
        this.db.exec("COMMIT");
        return "superseded";
      }
      this.db.exec("COMMIT");
      return "ignored";
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Deletes the local tombstone after the cloud delete succeeded (or the row
  // never existed in the cloud). Returns true when a tombstone row was removed.
  completeGearDelete(userId: string, gearId: string): boolean {
    const owner = requireUuid(userId, "userId");
    const id = requireUuid(gearId, "gearId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.findGearRow(id);
      this.deleteGearQueueRows(id);
      if (!row || row.userId !== owner || row.deletedAt === null) {
        this.db.exec("COMMIT");
        return false;
      }
      this.db.prepare("UPDATE activities SET gear_id = NULL WHERE gear_id = ?").run(id);
      const result = this.db
        .prepare("DELETE FROM gear WHERE id = ? AND user_id = ? AND deleted_at IS NOT NULL")
        .run(id, owner);
      this.db.exec("COMMIT");
      return result.changes > 0;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Manual "Sync now": turns failed gear items (uploads and pending deletes)
  // back into pending, ensures the matching queue row exists and clears the
  // retry budget/backoff. Returns how many failed items were revived.
  resetFailedGearForUser(userId: string, nowIso: string = this.nowIso()): number {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const revived = this.db
        .prepare(
          "UPDATE gear SET upload_state = 'pending' WHERE user_id = ? AND upload_state = 'failed'",
        )
        .run(owner);
      this.db
        .prepare(
          `INSERT INTO sync_queue
             (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
           SELECT 'gear', g.id, CASE WHEN g.deleted_at IS NOT NULL THEN 'delete' ELSE 'upsert' END,
                  '{}', 0, NULL, NULL, ?
           FROM gear g
           WHERE g.user_id = ? AND g.upload_state = 'pending'
           ON CONFLICT(entity_type, entity_id, operation) DO NOTHING`,
        )
        .run(nowIso, owner);
      this.db
        .prepare(
          `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
           WHERE entity_type = 'gear'
             AND entity_id IN (
               SELECT id FROM gear WHERE user_id = ? AND upload_state = 'pending'
             )`,
        )
        .run(owner);
      this.db.exec("COMMIT");
      return revived.changes;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Removes gear outbox rows that no longer match an uploadable gear state
  // (missing rows, wrong operation for a tombstone / live row, synced/local).
  cleanupGearSyncQueue(): number {
    const result = this.db
      .prepare(
        `DELETE FROM sync_queue
         WHERE entity_type = 'gear'
           AND NOT EXISTS (
             SELECT 1 FROM gear g
             WHERE g.id = sync_queue.entity_id
               AND g.upload_state IN ('pending', 'failed')
               AND ((sync_queue.operation = 'upsert' AND g.deleted_at IS NULL)
                 OR (sync_queue.operation = 'delete' AND g.deleted_at IS NOT NULL))
           )`,
      )
      .run();
    return result.changes;
  }

  // Next due retry for the owner across rides and gear so the sync timer wakes
  // for whichever entity backs off first.
  nextPendingGearUpload(userId: string): NextPendingUpload {
    const owner = requireUuid(userId, "userId");
    const row = this.db
      .prepare(
        `SELECT
           COUNT(*) AS pending,
           COALESCE(SUM(CASE WHEN q.id IS NULL OR q.next_attempt_at IS NULL THEN 1 ELSE 0 END), 0)
             AS immediate_count,
           MIN(CASE WHEN q.id IS NOT NULL AND q.next_attempt_at IS NOT NULL
                    THEN q.next_attempt_at END) AS earliest
         FROM gear g
         LEFT JOIN sync_queue q
           ON q.entity_type = 'gear' AND q.entity_id = g.id
          AND q.operation = CASE WHEN g.deleted_at IS NOT NULL THEN 'delete' ELSE 'upsert' END
         WHERE g.user_id = ? AND g.upload_state = 'pending'`,
      )
      .get(owner);
    const pending = row ? asNumber(row.pending) : 0;
    const immediate = row ? asNumber(row.immediate_count) > 0 : false;
    return {
      pending,
      immediate,
      earliest: row ? asOptionalString(row.earliest) : null,
    };
  }

  // After a gear uploads for the first time, rides that were uploaded while the
  // gear was not yet in the cloud are re-queued so their cloud gear_id is
  // backfilled (upsert is idempotent). Cloud copies are included so an earlier
  // null gear link from another device can also be healed.
  requeueSyncedActivitiesForGear(
    userId: string,
    gearId: string,
    nowIso: string = this.nowIso(),
  ): number {
    const owner = requireUuid(userId, "userId");
    const id = requireUuid(gearId, "gearId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const updated = this.db
        .prepare(
          `UPDATE activities SET upload_state = 'pending'
           WHERE user_id = ? AND gear_id = ? AND upload_state = 'synced' AND deleted_at IS NULL`,
        )
        .run(owner, id);
      if (updated.changes > 0) {
        this.db
          .prepare(
            `INSERT INTO sync_queue
               (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
             SELECT 'activity', a.id, 'upsert', '{}', 0, NULL, NULL, ?
             FROM activities a
             WHERE a.user_id = ? AND a.gear_id = ? AND a.upload_state = 'pending' AND a.deleted_at IS NULL
             ON CONFLICT(entity_type, entity_id, operation) DO UPDATE SET
               attempts = 0,
               next_attempt_at = NULL,
               last_error = NULL`,
          )
          .run(nowIso, owner, id);
      }
      this.db.exec("COMMIT");
      return updated.changes;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  // Idempotent cloud -> local gear merge by UUID (see decideGearMerge()). Never
  // enqueues uploads and never touches other accounts' rows or tombstones.
  mergeCloudGear(
    userId: string,
    incoming: readonly MappedCloudGear[],
    syncedAt: string = this.nowIso(),
  ): MergeCloudResult {
    const owner = requireUuid(userId, "userId");
    const result: MergeCloudResult = { inserted: 0, updated: 0, unchanged: 0, skipped: 0 };
    if (incoming.length === 0) return result;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const gear of incoming) {
        const id = normalizeUuid(gear.id);
        if (!id) {
          result.skipped += 1;
          continue;
        }
        const existing = this.findGearRow(id);
        const decision = decideGearMerge(
          existing
            ? {
                userId: existing.userId,
                uploadState: existing.uploadState,
                deletedAt: existing.deletedAt,
                cloudUpdatedAt: existing.cloudUpdatedAt,
              }
            : null,
          { cloudUpdatedAt: gear.cloudUpdatedAt },
          owner,
        );
        if (decision.action === "skip") {
          result.skipped += 1;
          continue;
        }
        if (decision.action === "noop") {
          result.unchanged += 1;
          continue;
        }
        // A different local dirty default (pending/failed) wins over the cloud
        // default flag until it uploads; otherwise apply the cloud default and
        // clear any stale local default of the same owner first.
        const wantsDefault = gear.isDefault && !this.hasDirtyGearDefault(owner, id);
        if (wantsDefault) {
          this.db
            .prepare(
              `UPDATE gear SET is_default = 0, updated_at = ?
               WHERE user_id = ? AND is_default = 1 AND id <> ?`,
            )
            .run(syncedAt, owner, id);
        }
        const appearanceJson = JSON.stringify(gear.appearance ?? {});
        if (decision.action === "insert") {
          this.db
            .prepare(INSERT_GEAR_SQL)
            .run(
              id,
              owner,
              gear.name,
              gear.kind,
              gear.brand,
              gear.model,
              gear.color,
              wantsDefault ? 1 : 0,
              appearanceJson,
              gear.mileageM,
              gear.retiredAt,
              "cloud",
              "synced",
              gear.cloudUpdatedAt,
              syncedAt,
              null,
              gear.createdAt,
              gear.cloudUpdatedAt,
              null,
            );
          result.inserted += 1;
        } else {
          this.db
            .prepare(
              `UPDATE gear SET
                 name = ?,
                 kind = ?,
                 brand = ?,
                 model = ?,
                 color = ?,
                 is_default = ?,
                 appearance_json = ?,
                 mileage_m = ?,
                 retired_at = ?,
                 upload_state = 'synced',
                 cloud_updated_at = ?,
                 synced_at = ?
               WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
            )
            .run(
              gear.name,
              gear.kind,
              gear.brand,
              gear.model,
              gear.color,
              wantsDefault ? 1 : 0,
              appearanceJson,
              gear.mileageM,
              gear.retiredAt,
              gear.cloudUpdatedAt,
              syncedAt,
              id,
              owner,
            );
          result.updated += 1;
        }
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return result;
  }

  private hasDirtyGearDefault(ownerId: string, exceptId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 AS found FROM gear
         WHERE user_id = ? AND is_default = 1 AND id <> ? AND deleted_at IS NULL
           AND upload_state IN ('pending', 'failed')
         LIMIT 1`,
      )
      .get(ownerId, exceptId);
    return row !== undefined;
  }

  // Cloud-deleted gear reconciliation (run only after a complete gear download):
  // locally synced rows missing from the cloud were deleted on another device,
  // so drop them here too (rides are unlinked by the FK / explicit update).
  reconcileCloudGearDeletes(
    userId: string,
    cloudGearIds: ReadonlySet<string>,
  ): ReconcileGearDeletesResult {
    const owner = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db
        .prepare(
          `SELECT id FROM gear
           WHERE user_id = ? AND upload_state = 'synced' AND deleted_at IS NULL`,
        )
        .all(owner);
      let deleted = 0;
      for (const row of rows) {
        const id = asString(row.id);
        if (cloudGearIds.has(id)) continue;
        this.db.prepare("UPDATE activities SET gear_id = NULL WHERE gear_id = ?").run(id);
        this.db.prepare("DELETE FROM gear WHERE id = ? AND user_id = ?").run(id, owner);
        deleted += 1;
      }
      // The cloud is authoritative for defaults on a complete download, so no
      // local promotion happens when a cloud-deleted default disappears; new
      // rides simply record no gear until the rider picks a default.
      this.db.exec("COMMIT");
      return { deleted };
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  private insertGearQueueRow(gearId: string, operation: "upsert" | "delete", createdAt: string): void {
    this.db.prepare(INSERT_GEAR_QUEUE_SQL).run(gearId, operation, createdAt);
  }

  private resetGearQueueRow(gearId: string, operation: "upsert" | "delete"): void {
    this.db
      .prepare(
        `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
         WHERE entity_type = 'gear' AND entity_id = ? AND operation = ?`,
      )
      .run(gearId, operation);
  }

  // Idempotent cloud -> local merge by UUID. See decideActivityMerge() for the
  // rules. Never enqueues uploads and never touches other accounts' rows.
  mergeCloudActivities(
    userId: string,
    incoming: readonly MappedCloudActivity[],
    syncedAt: string = this.nowIso(),
  ): MergeCloudResult {
    const owner = requireUuid(userId, "userId");
    const result: MergeCloudResult = { inserted: 0, updated: 0, unchanged: 0, skipped: 0 };
    if (incoming.length === 0) return result;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const activity of incoming) {
        const id = normalizeUuid(activity.id);
        if (!id) {
          result.skipped += 1;
          continue;
        }
        const existingRow = this.db
          .prepare(`SELECT ${ACTIVITY_COLUMNS} FROM activities WHERE id = ?`)
          .get(id);
        const existing = existingRow ? mapActivityRow(existingRow) : null;
        const decision = decideActivityMerge(
          existing
            ? {
                userId: existing.userId,
                uploadState: existing.uploadState,
                deletedAt: existing.deletedAt,
                cloudUpdatedAt: existing.cloudUpdatedAt,
              }
            : null,
          { cloudUpdatedAt: activity.cloudUpdatedAt },
          owner,
        );
        if (decision.action === "skip") {
          result.skipped += 1;
          continue;
        }
        if (decision.action === "noop") {
          result.unchanged += 1;
          continue;
        }
        const gearId =
          activity.gearId !== null && this.hasGearForOwner(activity.gearId, owner)
            ? activity.gearId
            : null;
        const summaryJson = JSON.stringify(activity.summary ?? {});
        if (decision.action === "insert") {
          this.db
            .prepare(INSERT_ACTIVITY_SQL)
            .run(
              id,
              owner,
              activity.startedAt,
              activity.endedAt,
              activity.durationS,
              activity.distanceM,
              activity.elevationGainM,
              activity.avgPowerW,
              activity.maxPowerW,
              activity.avgHrBpm,
              activity.maxHrBpm,
              activity.avgCadenceRpm,
              activity.maxCadenceRpm,
              activity.avgSpeedMps,
              activity.maxSpeedMps,
              activity.calories,
              activity.tssLoad,
              activity.workoutId,
              activity.workoutName,
              activity.routeId,
              activity.routeName,
              gearId,
              ACTIVITY_SOURCE,
              activity.isHistoric ? 1 : 0,
              summaryJson,
              "synced",
              activity.createdAt,
              activity.cloudUpdatedAt,
              null,
              "cloud",
              activity.cloudUpdatedAt,
              syncedAt,
              null,
            );
          this.deleteActivityQueueRow(id);
          result.inserted += 1;
        } else {
          this.db
            .prepare(UPDATE_MERGED_ACTIVITY_SQL)
            .run(
              activity.startedAt,
              activity.endedAt,
              activity.durationS,
              activity.distanceM,
              activity.elevationGainM,
              activity.avgPowerW,
              activity.maxPowerW,
              activity.avgHrBpm,
              activity.maxHrBpm,
              activity.avgCadenceRpm,
              activity.maxCadenceRpm,
              activity.avgSpeedMps,
              activity.maxSpeedMps,
              activity.calories,
              activity.tssLoad,
              activity.workoutId,
              activity.workoutName,
              activity.routeId,
              activity.routeName,
              gearId,
              activity.isHistoric ? 1 : 0,
              summaryJson,
              activity.cloudUpdatedAt,
              syncedAt,
              id,
              owner,
            );
          result.updated += 1;
        }
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return result;
  }

  // ---- External uploads (Step 9: Strava upload queue/status) ---------------

  private selectExternalUpload(
    provider: ExternalUploadProvider,
    activityId: string,
    userId: string,
  ): ExternalUploadRecord | null {
    const row = this.db
      .prepare(
        `SELECT user_id, activity_id, provider, status, attempts, next_attempt_at,
                last_error, external_activity_id, uploaded_at, created_at, updated_at
         FROM external_uploads
         WHERE provider = ? AND activity_id = ? AND user_id = ?`,
      )
      .get(provider, activityId, userId);
    return row ? mapExternalUploadRow(row) : null;
  }

  private requireOwnedLiveActivity(activityId: string, userId: string): void {
    const activity = this.db
      .prepare("SELECT user_id, deleted_at FROM activities WHERE id = ?")
      .get(activityId);
    const deletedAt = activity?.deleted_at;
    if (
      !activity ||
      (deletedAt !== null && deletedAt !== undefined) ||
      asOptionalString(activity.user_id) !== userId
    ) {
      throw new LocalStoreNotFoundError("Activity was not found for this account.");
    }
  }

  getExternalUpload(
    provider: ExternalUploadProvider,
    activityId: string,
    userId: string,
  ): ExternalUploadRecord | null {
    const normalizedProvider = normalizeUploadProvider(provider);
    const id = requireUuid(activityId, "activityId");
    const owner = requireUuid(userId, "userId");
    return this.selectExternalUpload(normalizedProvider, id, owner);
  }

  listExternalUploads(
    provider: ExternalUploadProvider,
    userId: string,
    limit = 500,
  ): ExternalUploadRecord[] {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const bounded = Math.max(1, Math.min(1000, Math.floor(Number.isFinite(limit) ? limit : 500)));
    const rows = this.db
      .prepare(
        `SELECT user_id, activity_id, provider, status, attempts, next_attempt_at,
                last_error, external_activity_id, uploaded_at, created_at, updated_at
         FROM external_uploads
         WHERE provider = ? AND user_id = ?
         ORDER BY updated_at DESC, activity_id ASC
         LIMIT ?`,
      )
      .all(normalizedProvider, owner, bounded);
    return rows.map(mapExternalUploadRow);
  }

  // Records a user's explicit upload intent for one owned local activity.
  // Idempotent per (provider, activity UUID): an already-uploaded row is
  // returned untouched, a failed row is revived, and a pending row is made
  // due immediately. Never creates a second row for the same activity.
  upsertExternalUploadIntent(input: {
    provider?: ExternalUploadProvider;
    activityId: string;
    userId: string;
    nowIso?: string;
  }): ExternalUploadResult {
    const provider = normalizeUploadProvider(input.provider);
    const activityId = requireUuid(input.activityId, "activityId");
    const owner = requireUuid(input.userId, "userId");
    const now = input.nowIso ?? this.nowIso();
    this.requireOwnedLiveActivity(activityId, owner);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.selectExternalUpload(provider, activityId, owner);
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO external_uploads
              (user_id, activity_id, provider, status, attempts, next_attempt_at,
               last_error, external_activity_id, uploaded_at, created_at, updated_at)
             VALUES (?, ?, ?, 'pending', 0, ?, NULL, NULL, NULL, ?, ?)`,
          )
          .run(owner, activityId, provider, now, now, now);
        const record = this.selectExternalUpload(provider, activityId, owner);
        this.db.exec("COMMIT");
        if (!record) throw new Error("External upload intent could not be read back.");
        return { record, created: true, alreadyUploaded: false };
      }
      if (existing.status === "uploaded") {
        this.db.exec("COMMIT");
        return { record: existing, created: false, alreadyUploaded: true };
      }
      if (existing.status === "failed") {
        this.db
          .prepare(
            `UPDATE external_uploads
             SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL,
                 updated_at = ?
             WHERE provider = ? AND activity_id = ? AND user_id = ?`,
          )
          .run(now, now, provider, activityId, owner);
      } else {
        this.db
          .prepare(
            `UPDATE external_uploads
             SET next_attempt_at = ?, last_error = NULL, updated_at = ?
             WHERE provider = ? AND activity_id = ? AND user_id = ?`,
          )
          .run(now, now, provider, activityId, owner);
      }
      const record = this.selectExternalUpload(provider, activityId, owner);
      this.db.exec("COMMIT");
      if (!record) throw new Error("External upload intent could not be read back.");
      return { record, created: false, alreadyUploaded: false };
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  listDueExternalUploads(
    provider: ExternalUploadProvider,
    userId: string,
    nowIso: string,
    limit: number,
  ): ExternalUploadRecord[] {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const now = normalizeOptionalIso(nowIso);
    if (!now) throw new LocalStoreValidationError("nowIso must be an ISO timestamp.");
    const bounded = Math.max(1, Math.min(100, Math.floor(Number.isFinite(limit) ? limit : 20)));
    const rows = this.db
      .prepare(
        `SELECT user_id, activity_id, provider, status, attempts, next_attempt_at,
                last_error, external_activity_id, uploaded_at, created_at, updated_at
         FROM external_uploads
         WHERE provider = ? AND user_id = ? AND status = 'pending'
           AND (next_attempt_at IS NULL OR next_attempt_at <= ?)
         ORDER BY (next_attempt_at IS NULL) DESC, next_attempt_at ASC,
                  updated_at ASC, activity_id ASC
         LIMIT ?`,
      )
      .all(normalizedProvider, owner, now, bounded);
    return rows.map(mapExternalUploadRow);
  }

  nextPendingExternalUpload(
    provider: ExternalUploadProvider,
    userId: string,
  ): NextPendingExternalUpload {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const rows = this.db
      .prepare(
        `SELECT next_attempt_at FROM external_uploads
         WHERE provider = ? AND user_id = ? AND status = 'pending'`,
      )
      .all(normalizedProvider, owner);
    const pending = rows.length;
    let immediate = false;
    const times: string[] = [];
    for (const row of rows) {
      const value = asOptionalString(row.next_attempt_at);
      if (value === null) {
        immediate = true;
      } else {
        const iso = normalizeOptionalIso(value);
        if (iso) times.push(iso);
        else immediate = true;
      }
    }
    times.sort();
    return { pending, immediate, earliest: immediate ? null : (times[0] ?? null) };
  }

  recordExternalUploadFailure(input: ExternalUploadFailureInput): ExternalUploadRecord | null {
    const provider = normalizeUploadProvider(input.provider);
    const activityId = requireUuid(input.activityId, "activityId");
    const owner = requireUuid(input.userId, "userId");
    const now = input.nowIso ?? this.nowIso();
    const nextAttemptAt = input.failed ? null : normalizeOptionalIso(input.nextAttemptAt);
    const tag = cleanUploadTag(input.errorTag);
    this.db
      .prepare(
        `UPDATE external_uploads
         SET attempts = attempts + 1, status = ?, next_attempt_at = ?, last_error = ?,
             updated_at = ?
         WHERE provider = ? AND activity_id = ? AND user_id = ? AND status <> 'uploaded'`,
      )
      .run(
        input.failed ? "failed" : "pending",
        nextAttemptAt,
        tag,
        now,
        provider,
        activityId,
        owner,
      );
    return this.selectExternalUpload(provider, activityId, owner);
  }

  completeExternalUpload(input: ExternalUploadCompleteInput): ExternalUploadRecord {
    const provider = normalizeUploadProvider(input.provider);
    const activityId = requireUuid(input.activityId, "activityId");
    const owner = requireUuid(input.userId, "userId");
    const externalId = input.externalActivityId.trim();
    if (externalId.length === 0 || externalId.length > 128) {
      throw new LocalStoreValidationError("externalActivityId must be 1–128 characters.");
    }
    const now = input.nowIso ?? this.nowIso();
    const uploadedAt = normalizeOptionalIso(input.uploadedAt) ?? now;
    const result = this.db
      .prepare(
        `UPDATE external_uploads
         SET status = 'uploaded', attempts = attempts + 1, next_attempt_at = NULL,
             last_error = NULL, external_activity_id = ?, uploaded_at = ?, updated_at = ?
         WHERE provider = ? AND activity_id = ? AND user_id = ?`,
      )
      .run(externalId, uploadedAt, now, provider, activityId, owner);
    const record = this.selectExternalUpload(provider, activityId, owner);
    if (result.changes === 0 || !record) {
      throw new LocalStoreNotFoundError("External upload record was not found.");
    }
    return record;
  }

  // Manual retry: revives failed rows (reset attempts/backoff) and makes all
  // pending rows due immediately for the signed-in owner.
  reviveExternalUploads(
    provider: ExternalUploadProvider,
    userId: string,
    nowIso?: string,
  ): number {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const now = nowIso ?? this.nowIso();
    let changed = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const cleared = this.db
        .prepare(
          `UPDATE external_uploads
           SET next_attempt_at = ?, updated_at = ?
           WHERE provider = ? AND user_id = ? AND status = 'pending'`,
        )
        .run(now, now, normalizedProvider, owner);
      const revived = this.db
        .prepare(
          `UPDATE external_uploads
           SET status = 'pending', attempts = 0, next_attempt_at = ?, last_error = NULL,
               updated_at = ?
           WHERE provider = ? AND user_id = ? AND status = 'failed'`,
        )
        .run(now, now, normalizedProvider, owner);
      changed = revived.changes + cleared.changes;
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return changed;
  }

  // Disconnect stops uploads: pending rows become failed with a short
  // "disconnected" tag rather than pretending they uploaded.
  cancelPendingExternalUploads(
    provider: ExternalUploadProvider,
    userId: string,
    nowIso?: string,
    reason = "disconnected",
  ): number {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const now = nowIso ?? this.nowIso();
    const tag = cleanUploadTag(reason) ?? "disconnected";
    const result = this.db
      .prepare(
        `UPDATE external_uploads
         SET status = 'failed', next_attempt_at = NULL, last_error = ?, updated_at = ?
         WHERE provider = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(tag, now, normalizedProvider, owner);
    return result.changes;
  }

  // Reconciles owner-readable cloud external_activity_links into local status.
  // Only links for locally known, owned, live activities are applied; updated
  // or uploaded cloud records win over stale pending/failed local rows.
  reconcileExternalUploads(
    provider: ExternalUploadProvider,
    userId: string,
    links: readonly CloudExternalUploadLink[],
    nowIso?: string,
  ): number {
    const normalizedProvider = normalizeUploadProvider(provider);
    const owner = requireUuid(userId, "userId");
    const now = nowIso ?? this.nowIso();
    if (links.length === 0) return 0;
    let applied = 0;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const link of links) {
        const activityId = normalizeUuid(link.activityId);
        if (!activityId) continue;
        const activity = this.db
          .prepare("SELECT user_id, deleted_at FROM activities WHERE id = ?")
          .get(activityId);
        const deletedAt = activity?.deleted_at;
        if (
          !activity ||
          (deletedAt !== null && deletedAt !== undefined) ||
          asOptionalString(activity.user_id) !== owner
        ) {
          continue;
        }
        const existing = this.selectExternalUpload(normalizedProvider, activityId, owner);
        const timestamp = normalizeOptionalIso(link.updatedAt) ?? now;
        const status = link.status;
        if (status === "uploaded") {
          const externalId =
            typeof link.externalActivityId === "string"
              ? link.externalActivityId.trim().slice(0, 128)
              : "";
          if (externalId.length === 0) continue;
          const uploadedAt = normalizeOptionalIso(link.uploadedAt) ?? timestamp;
          if (existing) {
            if (
              existing.status === "uploaded" &&
              existing.externalActivityId === externalId &&
              existing.uploadedAt === uploadedAt
            ) {
              continue;
            }
            this.db
              .prepare(
                `UPDATE external_uploads
                 SET status = 'uploaded', next_attempt_at = NULL, last_error = NULL,
                     external_activity_id = ?, uploaded_at = ?, updated_at = ?
                 WHERE provider = ? AND activity_id = ? AND user_id = ?`,
              )
              .run(externalId, uploadedAt, timestamp, normalizedProvider, activityId, owner);
          } else {
            this.db
              .prepare(
                `INSERT INTO external_uploads
                  (user_id, activity_id, provider, status, attempts, next_attempt_at,
                   last_error, external_activity_id, uploaded_at, created_at, updated_at)
                 VALUES (?, ?, ?, 'uploaded', 1, NULL, NULL, ?, ?, ?, ?)`,
              )
              .run(owner, activityId, normalizedProvider, externalId, uploadedAt, timestamp, timestamp);
          }
          applied += 1;
          continue;
        }
        if (existing?.status === "uploaded") continue;
        const tag = cleanUploadTag(link.lastError);
        if (status === "failed") {
          if (existing) {
            this.db
              .prepare(
                `UPDATE external_uploads
                 SET status = 'failed', next_attempt_at = NULL, last_error = ?,
                     external_activity_id = COALESCE(?, external_activity_id), updated_at = ?
                 WHERE provider = ? AND activity_id = ? AND user_id = ?`,
              )
              .run(tag ?? existing.lastError ?? "unknown", link.externalActivityId, timestamp, normalizedProvider, activityId, owner);
          } else {
            this.db
              .prepare(
                `INSERT INTO external_uploads
                  (user_id, activity_id, provider, status, attempts, next_attempt_at,
                   last_error, external_activity_id, uploaded_at, created_at, updated_at)
                 VALUES (?, ?, ?, 'failed', 0, NULL, ?, ?, NULL, ?, ?)`,
              )
              .run(owner, activityId, normalizedProvider, tag ?? "unknown", link.externalActivityId, timestamp, timestamp);
          }
          applied += 1;
          continue;
        }
        // Pending cloud link: preserve local retry schedule/attempts when the
        // row already exists locally; otherwise create a due pending record.
        if (existing) {
          const next = existing.nextAttemptAt ?? now;
          if (
            existing.status === "pending" &&
            existing.lastError === (tag ?? existing.lastError ?? null)
          ) {
            continue;
          }
          this.db
            .prepare(
              `UPDATE external_uploads
               SET status = 'pending', next_attempt_at = ?, last_error = ?, updated_at = ?
               WHERE provider = ? AND activity_id = ? AND user_id = ?`,
            )
            .run(next, tag ?? existing.lastError ?? null, timestamp, normalizedProvider, activityId, owner);
        } else {
          this.db
            .prepare(
              `INSERT INTO external_uploads
                (user_id, activity_id, provider, status, attempts, next_attempt_at,
                 last_error, external_activity_id, uploaded_at, created_at, updated_at)
               VALUES (?, ?, ?, 'pending', 0, ?, ?, NULL, NULL, ?, ?)`,
            )
            .run(owner, activityId, normalizedProvider, now, tag ?? null, timestamp, timestamp);
        }
        applied += 1;
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return applied;
  }

  // ---- Social cache (Step 8: friends, requests, blocks, leaderboards) ------

  private readSocialCacheMeta(scope: string, key: string): string | null {
    const row = this.db
      .prepare("SELECT fetched_at FROM social_cache_meta WHERE scope = ? AND cache_key = ?")
      .get(scope, key);
    return row ? asOptionalString(row.fetched_at) : null;
  }

  private writeSocialCacheMeta(scope: string, key: string, fetchedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO social_cache_meta (scope, cache_key, fetched_at)
         VALUES (?, ?, ?)
         ON CONFLICT(scope, cache_key) DO UPDATE SET fetched_at = excluded.fetched_at`,
      )
      .run(scope, key, fetchedAt);
  }

  getSocialCache(userId: string): SocialStateCache {
    const scope = requireUuid(userId, "userId");
    const friends = this.db
      .prepare(
        `SELECT friendship_id, user_id, handle, display_name, avatar_key, friends_since
         FROM friends_cache WHERE scope = ?
         ORDER BY display_name COLLATE NOCASE ASC, handle COLLATE NOCASE ASC, user_id ASC`,
      )
      .all(scope)
      .map(mapCachedFriendRow);
    const requests = this.db
      .prepare(
        `SELECT friendship_id, direction, user_id, handle, display_name, avatar_key, created_at
         FROM friend_requests_cache WHERE scope = ?
         ORDER BY created_at DESC, friendship_id ASC`,
      )
      .all(scope)
      .map(mapCachedRequestRow);
    const blocked = this.db
      .prepare(
        `SELECT user_id, handle, display_name, avatar_key, blocked_at
         FROM blocked_users_cache WHERE scope = ?
         ORDER BY blocked_at DESC, handle COLLATE NOCASE ASC, user_id ASC`,
      )
      .all(scope)
      .map(mapCachedBlockedRow);
    return {
      friends,
      incomingRequests: requests.filter((request) => request.direction === "incoming"),
      outgoingRequests: requests.filter((request) => request.direction === "outgoing"),
      blocked,
      friendsUpdatedAt: this.readSocialCacheMeta(scope, "friends"),
      requestsUpdatedAt: this.readSocialCacheMeta(scope, "requests"),
      blockedUpdatedAt: this.readSocialCacheMeta(scope, "blocked"),
    };
  }

  replaceSocialLists(
    userId: string,
    data: SocialListCacheData,
    fetchedAt: string = this.nowIso(),
  ): SocialStateCache {
    const scope = requireUuid(userId, "userId");
    const friends = data.friends.map(normalizeCacheFriend);
    const requests = [...data.incomingRequests, ...data.outgoingRequests].map(
      normalizeCacheRequest,
    );
    const blocked = data.blocked.map(normalizeCacheBlockedUser);
    const uniqueFriends = new Map<string, SocialFriend>();
    for (const friend of friends) uniqueFriends.set(friend.userId, friend);
    const uniqueRequests = new Map<string, SocialRequest>();
    for (const request of requests) uniqueRequests.set(request.friendshipId, request);
    const uniqueBlocked = new Map<string, BlockedUser>();
    for (const user of blocked) uniqueBlocked.set(user.userId, user);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare("DELETE FROM friends_cache WHERE scope = ?").run(scope);
      this.db.prepare("DELETE FROM friend_requests_cache WHERE scope = ?").run(scope);
      this.db.prepare("DELETE FROM blocked_users_cache WHERE scope = ?").run(scope);
      const insertFriend = this.db.prepare(
        `INSERT INTO friends_cache
           (scope, friendship_id, user_id, handle, display_name, avatar_key, friends_since)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const friend of uniqueFriends.values()) {
        insertFriend.run(
          scope,
          friend.friendshipId,
          friend.userId,
          friend.handle,
          friend.displayName,
          friend.avatarKey,
          friend.friendsSince,
        );
      }
      const insertRequest = this.db.prepare(
        `INSERT INTO friend_requests_cache
           (scope, friendship_id, direction, user_id, handle, display_name, avatar_key, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const request of uniqueRequests.values()) {
        insertRequest.run(
          scope,
          request.friendshipId,
          request.direction,
          request.userId,
          request.handle,
          request.displayName,
          request.avatarKey,
          request.createdAt,
        );
      }
      const insertBlocked = this.db.prepare(
        `INSERT INTO blocked_users_cache
           (scope, user_id, handle, display_name, avatar_key, blocked_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const user of uniqueBlocked.values()) {
        insertBlocked.run(
          scope,
          user.userId,
          user.handle,
          user.displayName,
          user.avatarKey,
          user.blockedAt,
        );
      }
      this.writeSocialCacheMeta(scope, "friends", fetchedAt);
      this.writeSocialCacheMeta(scope, "requests", fetchedAt);
      this.writeSocialCacheMeta(scope, "blocked", fetchedAt);
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return this.getSocialCache(scope);
  }

  getLeaderboardCache(
    userId: string,
    metric: LeaderboardMetric,
    period: LeaderboardPeriod,
  ): LeaderboardCacheData {
    const scope = requireUuid(userId, "userId");
    if (!isLeaderboardMetric(metric) || !isLeaderboardPeriod(period)) {
      throw new LocalStoreValidationError("Unsupported leaderboard metric or period.");
    }
    const fetchedAt = this.readSocialCacheMeta(scope, leaderboardCacheKey(metric, period));
    if (fetchedAt === null) return { rows: [], fetchedAt: null };
    const rows = this.db
      .prepare(
        `SELECT rank, user_id, handle, display_name, avatar_key, value, is_self
         FROM leaderboard_cache
         WHERE scope = ? AND metric = ? AND period = ?
         ORDER BY rank ASC, handle COLLATE NOCASE ASC, user_id ASC`,
      )
      .all(scope, metric, period)
      .map(mapCachedLeaderboardRow);
    return { rows, fetchedAt };
  }

  replaceLeaderboardCache(
    userId: string,
    metric: LeaderboardMetric,
    period: LeaderboardPeriod,
    rows: LeaderboardRow[],
    fetchedAt: string = this.nowIso(),
  ): LeaderboardCacheData {
    const scope = requireUuid(userId, "userId");
    if (!isLeaderboardMetric(metric) || !isLeaderboardPeriod(period)) {
      throw new LocalStoreValidationError("Unsupported leaderboard metric or period.");
    }
    const normalized = new Map<string, LeaderboardRow>();
    for (const row of rows) {
      const clean = normalizeCacheLeaderboardRow(row);
      normalized.set(clean.userId, clean);
    }
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("DELETE FROM leaderboard_cache WHERE scope = ? AND metric = ? AND period = ?")
        .run(scope, metric, period);
      const insert = this.db.prepare(
        `INSERT INTO leaderboard_cache
           (scope, metric, period, rank, user_id, handle, display_name, avatar_key, value, is_self)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const row of normalized.values()) {
        insert.run(
          scope,
          metric,
          period,
          row.rank,
          row.userId,
          row.handle,
          row.displayName,
          row.avatarKey,
          row.value,
          row.isSelf ? 1 : 0,
        );
      }
      this.writeSocialCacheMeta(scope, leaderboardCacheKey(metric, period), fetchedAt);
      this.db.exec("COMMIT");
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
    return this.getLeaderboardCache(scope, metric, period);
  }

  invalidateLeaderboards(userId: string): number {
    const scope = requireUuid(userId, "userId");
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const rows = this.db
        .prepare("DELETE FROM leaderboard_cache WHERE scope = ?")
        .run(scope);
      const meta = this.db
        .prepare(
          "DELETE FROM social_cache_meta WHERE scope = ? AND cache_key LIKE 'leaderboard:%'",
        )
        .run(scope);
      this.db.exec("COMMIT");
      return rows.changes + meta.changes;
    } catch (error) {
      this.rollbackQuietly();
      throw error;
    }
  }

  private rollbackQuietly(): void {
    try {
      this.db.exec("ROLLBACK");
    } catch {
      // Ignore rollback failures; keep the original error.
    }
  }

  private deleteActivityQueueRow(activityId: string): void {
    this.db
      .prepare(
        "DELETE FROM sync_queue WHERE entity_type = 'activity' AND entity_id = ? AND operation = 'upsert'",
      )
      .run(activityId);
  }

  private resetActivityQueueRow(activityId: string): void {
    this.db
      .prepare(
        `UPDATE sync_queue SET attempts = 0, next_attempt_at = NULL, last_error = NULL
         WHERE entity_type = 'activity' AND entity_id = ? AND operation = 'upsert'`,
      )
      .run(activityId);
  }

  private insertSyncQueueRow(entry: NormalizedSyncQueueInput): EnqueueSyncResult {
    const result = this.db
      .prepare(INSERT_SYNC_QUEUE_SQL)
      .run(
        entry.entityType,
        entry.entityId,
        entry.operation,
        JSON.stringify(entry.payload),
        entry.nextAttemptAt,
        this.nowIso(),
      );
    if (result.changes > 0) return { id: result.lastInsertRowid, created: true };
    const existing = this.db
      .prepare(
        `SELECT id FROM sync_queue
         WHERE entity_type = ? AND entity_id = ? AND operation = ?`,
      )
      .get(entry.entityType, entry.entityId, entry.operation);
    return { id: existing ? asNumber(existing.id) : 0, created: false };
  }
}

export interface OpenLocalStoreOptions {
  nowIso?: () => string;
}

export function openLocalActivityStore(
  dbPath: string = resolveLocalDbPath(),
  options: OpenLocalStoreOptions = {},
): LocalActivityStore {
  ensureParentDirectory(dbPath);
  const db = openSqliteDatabase(dbPath);
  try {
    configureLocalDatabase(db);
    migrateLocalDatabase(db);
    return new LocalActivityStore(db, options.nowIso);
  } catch (error) {
    try {
      db.close();
    } catch {
      // Ignore close errors while unwinding the open failure.
    }
    throw error;
  }
}
