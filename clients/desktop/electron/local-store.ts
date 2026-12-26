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
  is_historic, summary_json, upload_state, created_at, updated_at, deleted_at`;

const INSERT_ACTIVITY_SQL = `
  INSERT INTO activities (${ACTIVITY_COLUMNS})
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

export interface RecordActivityOptions {
  // Main-process default is `pending` (queued for future cloud sync).
  uploadState?: ActivityUploadState;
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
            null,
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

  listActivities(query: ActivityListQuery = {}): LocalActivity[] {
    const normalized = normalizeActivityListQuery(query);
    if (!normalized.ok) throw new LocalStoreValidationError(normalized.error);
    const { limit, offset } = normalized.value;
    const rows = this.db
      .prepare(
        `SELECT ${ACTIVITY_COLUMNS}
         FROM activities
         WHERE deleted_at IS NULL
         ORDER BY started_at DESC, created_at DESC, id DESC
         LIMIT ? OFFSET ?`,
      )
      .all(limit, offset);
    return rows.map(mapActivityRow);
  }

  countActivities(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM activities WHERE deleted_at IS NULL")
      .get();
    return row ? asNumber(row.count) : 0;
  }

  getActivity(id: string): LocalActivity | null {
    const normalizedId = normalizeUuid(id);
    if (!normalizedId) return null;
    const row = this.db
      .prepare(
        `SELECT ${ACTIVITY_COLUMNS}
         FROM activities
         WHERE id = ? AND deleted_at IS NULL`,
      )
      .get(normalizedId);
    return row ? mapActivityRow(row) : null;
  }

  activityStats(): ActivityStats {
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
         WHERE deleted_at IS NULL`,
      )
      .get();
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
