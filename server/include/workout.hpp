// Structured workout model + a pure runner state machine.
//
// A workout is an ordered list of steps. Each step lasts a number of seconds
// and targets either:
//   - ERG power in watts (start -> end; equal for a flat step, ramp otherwise), or
//   - SIM gradient in 0.01 % units (start -> end; equal for a flat grade, ramp
//     otherwise; clamped/validated to ±20.00 % = ±2000).
// plus an optional advisory cadence cue. The runner holds no BLE/I/O/wall-clock
// state: the caller supplies the time on each tick so the whole ride can be
// simulated in unit tests.
#pragma once

#include <chrono>
#include <cstdint>
#include <string>
#include <vector>

#include "protocol_generated.hpp"

namespace caferide {

enum class WorkoutStepMode : uint8_t {
    Erg = WORKOUT_STEP_MODE_ERG,
    Sim = WORKOUT_STEP_MODE_SIM,
};

// Structured workout classification (persisted + carried on the wire).
enum class WorkoutCategory : uint8_t {
    General = WORKOUT_CATEGORY_GENERAL,
    Base = WORKOUT_CATEGORY_BASE,
    Recovery = WORKOUT_CATEGORY_RECOVERY,
    Tempo = WORKOUT_CATEGORY_TEMPO,
    SweetSpot = WORKOUT_CATEGORY_SWEET_SPOT,
    Threshold = WORKOUT_CATEGORY_THRESHOLD,
    Vo2Max = WORKOUT_CATEGORY_VO2_MAX,
    Sprint = WORKOUT_CATEGORY_SPRINT,
    Climb = WORKOUT_CATEGORY_CLIMB,
    Mixed = WORKOUT_CATEGORY_MIXED,
    Warmup = WORKOUT_CATEGORY_WARMUP,
};

enum class WorkoutDifficulty : uint8_t {
    Easy = WORKOUT_DIFFICULTY_EASY,
    Moderate = WORKOUT_DIFFICULTY_MODERATE,
    Hard = WORKOUT_DIFFICULTY_HARD,
    Extreme = WORKOUT_DIFFICULTY_EXTREME,
};

constexpr int kMinSimGradeCentiPct = -2000; // -20.00 %
constexpr int kMaxSimGradeCentiPct = 2000;  // +20.00 %
constexpr size_t kMaxWorkoutDescriptionLen = 160;

struct WorkoutStep {
    std::string label;
    int duration_s = 300;
    int start_power_w = 100;
    int end_power_w = 100;
    int target_cadence_rpm = 0; // 0 = no cadence cue
    // Defaults keep existing five-field initializers valid; those load as ERG.
    WorkoutStepMode mode = WorkoutStepMode::Erg;
    int start_grade_centi_pct = 0; // SIM target grade, 0.01 % units
    int end_grade_centi_pct = 0;   // SIM ramp end grade, 0.01 % units
};

struct Workout {
    std::string id;
    std::string name;
    std::vector<WorkoutStep> steps;
    // Trailing classification fields default safely so existing aggregate
    // initializers and legacy stored workouts stay General / Moderate.
    WorkoutCategory category = WorkoutCategory::General;
    WorkoutDifficulty difficulty = WorkoutDifficulty::Moderate;
    std::string description;
};

enum class WorkoutStatus : uint8_t {
    Idle = WORKOUT_STATUS_IDLE,
    Running = WORKOUT_STATUS_RUNNING,
    Paused = WORKOUT_STATUS_PAUSED,
    Finished = WORKOUT_STATUS_FINISHED,
};

enum class WorkoutPauseReason : uint8_t {
    None = WORKOUT_PAUSE_NONE,
    User = WORKOUT_PAUSE_USER,
    Trainer = WORKOUT_PAUSE_TRAINER, // auto-paused: trainer disconnected / control unavailable
};

struct WorkoutSnapshot {
    WorkoutStatus status = WorkoutStatus::Idle;
    WorkoutPauseReason pause_reason = WorkoutPauseReason::None;
    std::string workout_id;
    std::string workout_name;
    uint8_t step_index = 0;
    uint8_t step_count = 0;
    std::string step_label;
    uint16_t step_duration_s = 0;
    uint16_t step_remaining_s = 0;
    // Current interpolated target. ERG steps expose target_power_w (and
    // target_grade_centi_pct == 0); SIM steps expose target_grade_centi_pct
    // (and target_power_w == 0). target_mode says which is authoritative.
    uint16_t target_power_w = 0;
    int16_t target_grade_centi_pct = 0;
    uint8_t target_mode = WORKOUT_STEP_MODE_ERG;
    uint8_t target_cadence_rpm = 0;
    uint32_t total_elapsed_s = 0;
    uint32_t workout_remaining_s = 0;
};

bool is_valid_workout_category(int value);
bool is_valid_workout_difficulty(int value);

// Validate a workout definition; on failure returns false and sets error_out.
bool validate_workout(const Workout& workout, std::string& error_out);

class WorkoutRunner {
public:
    using Clock = std::chrono::steady_clock;
    using TimePoint = Clock::time_point;

    void start(const Workout& workout, TimePoint now);
    void stop();
    void set_user_paused(bool paused, TimePoint now);
    // Advance the clock. trainer_ready == false auto-pauses (no time accrues).
    void tick(TimePoint now, bool trainer_ready);

    WorkoutStatus status() const { return status_; }
    bool active() const {
        return status_ == WorkoutStatus::Running || status_ == WorkoutStatus::Paused;
    }

    // Interpolated targets for the current step, 0 when idle/finished or when
    // the current step targets the other mode.
    int target_power_w() const;
    int target_grade_centi_pct() const;
    WorkoutStepMode target_mode() const;

    WorkoutSnapshot snapshot() const;

private:
    Workout workout_;
    WorkoutStatus status_ = WorkoutStatus::Idle;
    bool user_paused_ = false;
    bool auto_paused_ = false;
    size_t step_index_ = 0;
    double step_elapsed_s_ = 0.0;
    double total_elapsed_s_ = 0.0;
    TimePoint last_tick_{};
};

} // namespace caferide
