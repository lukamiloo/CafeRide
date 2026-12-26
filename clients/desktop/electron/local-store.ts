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
import { decideActivityMerge, type MappedCloudActivity } from "./sync-mapping";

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

const GEAR_COLUMNS = `id, name, kind, is_default, appearance_json, mileage_m,
  retired_at, created_at, updated_at`;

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
    name: asString(row.name),
    kind:
      kind === "bike" || kind === "shoes" || kind === "trainer" || kind === "other"
        ? kind
        : "bike",
    isDefault: asNumber(row.is_default) === 1,
    appearance: parseJsonObject(row.appearance_json),
    mileageM: asNumber(row.mileage_m),
    retiredAt: asOptionalString(row.retired_at),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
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
  // Active gear only by default? `listGear()` returns every row (default
  // first); pass includeRetired: false for picker-style lists.
  includeRetired?: boolean;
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

  upsertGear(input: unknown): LocalGear {
    const normalized = normalizeGearInput(input);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const gear = normalized.value;
    const now = this.nowIso();
    const appearanceJson = JSON.stringify(gear.appearance);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db.prepare("SELECT id FROM gear WHERE id = ?").get(gear.id);
      if (gear.isDefault) {
        this.db
          .prepare("UPDATE gear SET is_default = 0, updated_at = ? WHERE is_default = 1 AND id <> ?")
          .run(now, gear.id);
      }
      if (!existing) {
        this.db
          .prepare(
            `INSERT INTO gear (${GEAR_COLUMNS})
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            gear.id,
            gear.name,
            gear.kind,
            gear.isDefault ? 1 : 0,
            appearanceJson,
            gear.mileageM,
            gear.retiredAt,
            now,
            now,
          );
      } else {
        this.db
          .prepare(
            `UPDATE gear SET
               name = ?,
               kind = ?,
               is_default = ?,
               appearance_json = ?,
               mileage_m = ?,
               retired_at = ?,
               updated_at = ?
             WHERE id = ?`,
          )
          .run(
            gear.name,
            gear.kind,
            gear.isDefault ? 1 : 0,
            appearanceJson,
            gear.mileageM,
            gear.retiredAt,
            now,
            gear.id,
          );
      }
      const row = this.db
        .prepare(`SELECT ${GEAR_COLUMNS} FROM gear WHERE id = ?`)
        .get(gear.id);
      this.db.exec("COMMIT");
      if (!row) throw new Error("Upserted gear could not be read back.");
      return mapGearRow(row);
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failures; keep the original error.
      }
      throw error;
    }
  }

  listGear(options: GearListOptions = {}): LocalGear[] {
    const includeRetired = options.includeRetired ?? true;
    const rows = this.db
      .prepare(
        `SELECT ${GEAR_COLUMNS}
         FROM gear
         WHERE (? = 1 OR retired_at IS NULL)
         ORDER BY is_default DESC, (retired_at IS NULL) DESC, name COLLATE NOCASE ASC, id ASC`,
      )
      .all(includeRetired ? 1 : 0);
    return rows.map(mapGearRow);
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
    const row = this.db.prepare("SELECT 1 AS found FROM gear WHERE id = ?").get(normalized);
    return row !== undefined;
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
          activity.gearId !== null && this.hasGear(activity.gearId) ? activity.gearId : null;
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
