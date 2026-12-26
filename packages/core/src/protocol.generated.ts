// AUTO-GENERATED FILE — DO NOT EDIT.
// Source: protocol/spec.json
// Regenerate: npm run protocol:gen
// Check freshness: npm run protocol:check

// ---- Message types -----------------------------------------------
export const MSG_SENSOR_DATA = 0x01;
export const MSG_SENSOR_LIST = 0x02;
export const MSG_HEARTBEAT = 0x03;
export const MSG_ERROR = 0x04;
export const MSG_SET_TARGET_POWER = 0x05;
export const MSG_TRAINER_STATE = 0x06;
export const MSG_DEVICE_LIST = 0x07;
export const MSG_SCAN = 0x08;
export const MSG_SELECT_DEVICE = 0x09;
export const MSG_SAVE_WORKOUT = 0x0a;
export const MSG_DELETE_WORKOUT = 0x0b;
export const MSG_START_WORKOUT = 0x0c;
export const MSG_STOP_WORKOUT = 0x0d;
export const MSG_SET_WORKOUT_PAUSED = 0x0e;
export const MSG_WORKOUT_LIST = 0x0f;
export const MSG_WORKOUT_STATE = 0x10;
export const MSG_SET_TRAINER_SIM = 0x11;

// ---- Error codes -------------------------------------------------
export const ERR_SENSOR_DISCONNECTED = 1;
export const ERR_UNKNOWN_METRIC = 2;
export const ERR_BLE_UNAVAILABLE = 3;
export const ERR_BLE_CONNECT = 4;
export const ERR_TRAINER_CONTROL = 5;
export const ERR_WORKOUT_INVALID = 6;
export const ERR_WORKOUT_NOT_FOUND = 7;
export const ERR_WORKOUT_ACTIVE = 8;

// ---- Trainer modes and control states ----------------------------
export const TRAINER_MODE_OFF = 0;
export const TRAINER_MODE_ERG = 1;
export const TRAINER_MODE_SIM = 2;
export const TRAINER_CONTROL_UNAVAILABLE = 0;
export const TRAINER_CONTROL_AVAILABLE = 1;
export const TRAINER_CONTROL_ACQUIRED = 2;

// ---- Device kinds ------------------------------------------------
export const DEVICE_KIND_TRAINER = 0;
export const DEVICE_KIND_HR = 1;
export const DEVICE_KIND_CADENCE = 2;

// ---- Metric codes ------------------------------------------------
export const METRIC_POWER = 0;
export const METRIC_HEART_RATE = 1;
export const METRIC_CADENCE = 2;
export const METRIC_SPEED = 3;
export const METRIC_DISTANCE = 4;
export const METRIC_ENERGY = 5;

// ---- Workout statuses and pause reasons --------------------------
export const WORKOUT_STATUS_IDLE = 0;
export const WORKOUT_STATUS_RUNNING = 1;
export const WORKOUT_STATUS_PAUSED = 2;
export const WORKOUT_STATUS_FINISHED = 3;
export const WORKOUT_PAUSE_NONE = 0;
export const WORKOUT_PAUSE_USER = 1;
export const WORKOUT_PAUSE_TRAINER = 2;

// ---- Workout step modes ------------------------------------------
export const WORKOUT_STEP_MODE_ERG = 0;
export const WORKOUT_STEP_MODE_SIM = 1;

// ---- Workout categories ------------------------------------------
export const WORKOUT_CATEGORY_GENERAL = 0;
export const WORKOUT_CATEGORY_BASE = 1;
export const WORKOUT_CATEGORY_RECOVERY = 2;
export const WORKOUT_CATEGORY_TEMPO = 3;
export const WORKOUT_CATEGORY_SWEET_SPOT = 4;
export const WORKOUT_CATEGORY_THRESHOLD = 5;
export const WORKOUT_CATEGORY_VO2_MAX = 6;
export const WORKOUT_CATEGORY_SPRINT = 7;
export const WORKOUT_CATEGORY_CLIMB = 8;
export const WORKOUT_CATEGORY_MIXED = 9;
export const WORKOUT_CATEGORY_WARMUP = 10;

// ---- Workout difficulties ----------------------------------------
export const WORKOUT_DIFFICULTY_EASY = 0;
export const WORKOUT_DIFFICULTY_MODERATE = 1;
export const WORKOUT_DIFFICULTY_HARD = 2;
export const WORKOUT_DIFFICULTY_EXTREME = 3;

// ---- Metric display metadata --------------------------------
export const METRIC_NAMES: Record<number, string> = {
  [METRIC_POWER]: "Power",
  [METRIC_HEART_RATE]: "Heart Rate",
  [METRIC_CADENCE]: "Cadence",
  [METRIC_SPEED]: "Speed",
  [METRIC_DISTANCE]: "Distance",
  [METRIC_ENERGY]: "Energy",
};

// Display units. Wire values are SI (m/s, m, kJ); the renderer converts.
export const METRIC_UNITS: Record<number, string> = {
  [METRIC_POWER]: "W",
  [METRIC_HEART_RATE]: "bpm",
  [METRIC_CADENCE]: "rpm",
  [METRIC_SPEED]: "km/h",
  [METRIC_DISTANCE]: "km",
  [METRIC_ENERGY]: "kJ",
};
