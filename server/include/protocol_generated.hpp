// AUTO-GENERATED FILE — DO NOT EDIT.
// Source: protocol/spec.json
// Regenerate: npm run protocol:gen
// Check freshness: npm run protocol:check
#pragma once

#include <cstdint>

namespace caferide {

// ---- Message types (type:u8) -------------------------------------------
enum : uint8_t {
    MSG_SENSOR_DATA = 0x01, // server->client: Repeated sensor sample records (sensor_id:u16, metric:u8, value:f32, timestamp_ms:u32).
    MSG_SENSOR_LIST = 0x02, // server->client: Repeated sensor records (sensor_id:u16, name_len:u8, UTF-8 name).
    MSG_HEARTBEAT = 0x03, // server->client: Server uptime in seconds (uptime_s:u32).
    MSG_ERROR = 0x04, // server->client: Error report (code:u16, msg_len:u16, UTF-8 message).
    MSG_SET_TARGET_POWER = 0x05, // client->server: Manual ERG control (mode:u8, target_w:i16). Rejected while a workout is active.
    MSG_TRAINER_STATE = 0x06, // server->client: Current resistance mode, target and control state (mode:u8, target_w:i16, control:u8, sim_grade_centi_pct:i16).
    MSG_DEVICE_LIST = 0x07, // server->client: Discovered BLE devices (count:u8, repeated device records).
    MSG_SCAN = 0x08, // client->server: Request a fresh one-shot BLE scan (no payload).
    MSG_SELECT_DEVICE = 0x09, // client->server: Connect a device slot to a discovered id (kind:u8, id_len:u8, id bytes).
    MSG_SAVE_WORKOUT = 0x0A, // client->server: Create (empty id) or update a workout (id string, name string, step_count:u8, steps with duration, ERG power or SIM grade targets, cadence, label, then optional trailing category:u8, difficulty:u8, description string).
    MSG_DELETE_WORKOUT = 0x0B, // client->server: Delete a saved workout by id (id string).
    MSG_START_WORKOUT = 0x0C, // client->server: Start a saved workout by id (id string), replacing any active workout.
    MSG_STOP_WORKOUT = 0x0D, // client->server: Stop the active workout and release resistance (no payload).
    MSG_SET_WORKOUT_PAUSED = 0x0E, // client->server: Manually pause or resume the active workout (paused:u8, 0=resume, 1=pause).
    MSG_WORKOUT_LIST = 0x0F, // server->client: Full workout library snapshot (count:u8, repeated id/name/step records with mode and ERG power / SIM grade targets, then optional trailing classification metadata for each workout).
    MSG_WORKOUT_STATE = 0x10, // server->client: Progress snapshot for the active workout (status, pause reason, step progress, target mode with ERG power or SIM grade, timers).
    MSG_SET_TRAINER_SIM = 0x11, // client->server: Virtual grade simulation (grade_centi_pct:i16, 0.01% units, clamped to +-2000). Rejected while a workout is active.
};

// ---- Error codes (ERROR payload code:u16) ------------------------------
enum : uint16_t {
    ERR_SENSOR_DISCONNECTED = 1, // Sensor source disconnected.
    ERR_UNKNOWN_METRIC = 2, // Unknown metric code.
    ERR_BLE_UNAVAILABLE = 3, // BLE unavailable (no adapter, permission denied, or device switching unsupported).
    ERR_BLE_CONNECT = 4, // BLE connect failure / unknown device.
    ERR_TRAINER_CONTROL = 5, // Trainer ERG/simulation control unavailable or rejected.
    ERR_WORKOUT_INVALID = 6, // Invalid or malformed workout definition.
    ERR_WORKOUT_NOT_FOUND = 7, // Saved workout not found.
    ERR_WORKOUT_ACTIVE = 8, // Workout active; manual ERG/simulation control blocked.
};

// ---- Trainer modes -----------------------------------------------------
enum : uint8_t {
    TRAINER_MODE_OFF = 0, // Off / free ride (resistance released).
    TRAINER_MODE_ERG = 1, // ERG mode at target power.
    TRAINER_MODE_SIM = 2, // Simulation mode at the requested grade (FTMS 0x11).
};

// ---- Trainer control states --------------------------------------------
enum : uint8_t {
    TRAINER_CONTROL_UNAVAILABLE = 0, // No writable control point discovered.
    TRAINER_CONTROL_AVAILABLE = 1, // Control point present, control not granted.
    TRAINER_CONTROL_ACQUIRED = 2, // Control granted.
};

// ---- Device kinds ------------------------------------------------------
enum : uint8_t {
    DEVICE_KIND_TRAINER = 0, // Smart trainer (FTMS) or standalone power meter (CPS).
    DEVICE_KIND_HR = 1, // Heart-rate strap.
    DEVICE_KIND_CADENCE = 2, // Standalone cadence sensor.
};

// ---- Metric codes ------------------------------------------------------
enum : uint8_t {
    METRIC_POWER = 0, // Instantaneous power in watts.
    METRIC_HEART_RATE = 1, // Heart rate in beats per minute.
    METRIC_CADENCE = 2, // Pedal cadence in revolutions per minute.
    METRIC_SPEED = 3, // Speed; wire value is metres per second, displayed as km/h.
    METRIC_DISTANCE = 4, // Distance; wire value is metres, displayed as km.
    METRIC_ENERGY = 5, // Accumulated energy in kilojoules.
};

// ---- Workout statuses --------------------------------------------------
enum : uint8_t {
    WORKOUT_STATUS_IDLE = 0, // No workout active.
    WORKOUT_STATUS_RUNNING = 1, // Workout running.
    WORKOUT_STATUS_PAUSED = 2, // Workout paused (user or auto-pause).
    WORKOUT_STATUS_FINISHED = 3, // Workout completed naturally; resistance released.
};

// ---- Workout pause reasons ---------------------------------------------
enum : uint8_t {
    WORKOUT_PAUSE_NONE = 0, // Not paused.
    WORKOUT_PAUSE_USER = 1, // Paused by the user.
    WORKOUT_PAUSE_TRAINER = 2, // Auto-paused because the trainer is disconnected or ERG control is unavailable.
};

// ---- Workout step modes ------------------------------------------------
enum : uint8_t {
    WORKOUT_STEP_MODE_ERG = 0, // Interval targets ERG power in watts (start_power_w to end_power_w).
    WORKOUT_STEP_MODE_SIM = 1, // Interval targets SIM gradient in 0.01 % units (start_grade_centi_pct to end_grade_centi_pct, -2000..+2000).
};

// ---- Workout categories ------------------------------------------------
enum : uint8_t {
    WORKOUT_CATEGORY_GENERAL = 0, // General / uncategorized (default when metadata is absent).
    WORKOUT_CATEGORY_BASE = 1, // Base / endurance aerobic work.
    WORKOUT_CATEGORY_RECOVERY = 2, // Active recovery and easy spinning.
    WORKOUT_CATEGORY_TEMPO = 3, // Tempo (steady aerobic power).
    WORKOUT_CATEGORY_SWEET_SPOT = 4, // Sweet spot (just below threshold).
    WORKOUT_CATEGORY_THRESHOLD = 5, // Threshold / FTP work.
    WORKOUT_CATEGORY_VO2_MAX = 6, // VO2 max intervals.
    WORKOUT_CATEGORY_SPRINT = 7, // Sprint / anaerobic power.
    WORKOUT_CATEGORY_CLIMB = 8, // Climbing and gradient (SIM) sessions.
    WORKOUT_CATEGORY_MIXED = 9, // Mixed / race simulation.
    WORKOUT_CATEGORY_WARMUP = 10, // Warm-up / opener.
};

// ---- Workout difficulties ----------------------------------------------
enum : uint8_t {
    WORKOUT_DIFFICULTY_EASY = 0, // Easy — conversational effort, recovery or gentle introduction.
    WORKOUT_DIFFICULTY_MODERATE = 1, // Moderate — steady work, default when metadata is absent.
    WORKOUT_DIFFICULTY_HARD = 2, // Hard — demanding intervals or a long session.
    WORKOUT_DIFFICULTY_EXTREME = 3, // Extreme — very demanding, for experienced riders.
};

} // namespace caferide
