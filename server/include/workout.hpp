// Structured ERG workout model + a pure runner state machine.
//
// A workout is an ordered list of steps. Each step lasts a number of seconds
// and targets a power range (start -> end; equal for a flat step), plus an
// optional advisory cadence cue. The runner holds no BLE/I/O/wall-clock state:
// the caller supplies the time on each tick so the whole ride can be simulated
// in unit tests.
#pragma once

#include <chrono>
#include <cstdint>
#include <string>
#include <vector>

#include "protocol_generated.hpp"

namespace caferide {

struct WorkoutStep {
    std::string label;
    int duration_s = 300;
    int start_power_w = 100;
    int end_power_w = 100;
    int target_cadence_rpm = 0; // 0 = no cadence cue
};

struct Workout {
    std::string id;
    std::string name;
    std::vector<WorkoutStep> steps;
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
    Trainer = WORKOUT_PAUSE_TRAINER, // auto-paused: trainer disconnected / ERG control unavailable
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
    uint16_t target_power_w = 0;
    uint8_t target_cadence_rpm = 0;
    uint32_t total_elapsed_s = 0;
    uint32_t workout_remaining_s = 0;
};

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

    // Interpolated target for the current step, 0 when idle/finished.
    int target_power_w() const;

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
