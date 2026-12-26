#include "workout.hpp"

#include <algorithm>
#include <cmath>
#include <string_view>

namespace caferide {
namespace {

constexpr int kMaxSteps = 100;
constexpr size_t kMaxNameLen = 48;
constexpr size_t kMaxLabelLen = 32;
constexpr int kMaxDurationS = 3600;
constexpr int kMaxPowerW = 2000;

bool has_forbidden(std::string_view s) {
    for (const char c : s) {
        if (c == '|' || c == '\n' || c == '\r') return true;
    }
    return false;
}

int clampi(int v, int lo, int hi) {
    return std::clamp(v, lo, hi);
}

bool is_valid_mode(WorkoutStepMode mode) {
    const uint8_t raw = static_cast<uint8_t>(mode);
    return raw == WORKOUT_STEP_MODE_ERG || raw == WORKOUT_STEP_MODE_SIM;
}

} // namespace

bool is_valid_workout_category(int value) {
    return value >= WORKOUT_CATEGORY_GENERAL && value <= WORKOUT_CATEGORY_WARMUP;
}

bool is_valid_workout_difficulty(int value) {
    return value >= WORKOUT_DIFFICULTY_EASY && value <= WORKOUT_DIFFICULTY_EXTREME;
}

bool validate_workout(const Workout& workout, std::string& error_out) {
    const std::string& name = workout.name;
    if (name.empty()) {
        error_out = "workout name is required";
        return false;
    }
    if (name.size() > kMaxNameLen) {
        error_out = "workout name is too long (max 48)";
        return false;
    }
    if (has_forbidden(name)) {
        error_out = "workout name cannot contain | or newlines";
        return false;
    }
    if (!is_valid_workout_category(static_cast<int>(workout.category))) {
        error_out = "workout category is invalid";
        return false;
    }
    if (!is_valid_workout_difficulty(static_cast<int>(workout.difficulty))) {
        error_out = "workout difficulty is invalid";
        return false;
    }
    if (workout.description.size() > kMaxWorkoutDescriptionLen) {
        error_out = "workout description is too long (max 160)";
        return false;
    }
    if (has_forbidden(workout.description)) {
        error_out = "workout description cannot contain | or newlines";
        return false;
    }
    if (workout.steps.empty()) {
        error_out = "workout needs at least one step";
        return false;
    }
    if (workout.steps.size() > static_cast<size_t>(kMaxSteps)) {
        error_out = "too many steps (max 100)";
        return false;
    }
    for (size_t i = 0; i < workout.steps.size(); ++i) {
        const auto& st = workout.steps[i];
        const std::string prefix = "step " + std::to_string(i + 1) + ": ";
        if (st.duration_s < 1 || st.duration_s > kMaxDurationS) {
            error_out = prefix + "duration must be 1-3600 s";
            return false;
        }
        if (!is_valid_mode(st.mode)) {
            error_out = prefix + "target mode must be ERG or SIM";
            return false;
        }
        if (st.mode == WorkoutStepMode::Erg) {
            if (st.start_power_w < 0 || st.start_power_w > kMaxPowerW ||
                st.end_power_w < 0 || st.end_power_w > kMaxPowerW) {
                error_out = prefix + "power must be 0-2000 W";
                return false;
            }
        } else {
            if (st.start_grade_centi_pct < kMinSimGradeCentiPct ||
                st.start_grade_centi_pct > kMaxSimGradeCentiPct ||
                st.end_grade_centi_pct < kMinSimGradeCentiPct ||
                st.end_grade_centi_pct > kMaxSimGradeCentiPct) {
                error_out = prefix + "grade must be -20.00% to +20.00%";
                return false;
            }
        }
        if (st.target_cadence_rpm != 0 &&
            (st.target_cadence_rpm < 30 || st.target_cadence_rpm > 200)) {
            error_out = prefix + "cadence must be blank or 30-200 rpm";
            return false;
        }
        if (st.label.size() > kMaxLabelLen) {
            error_out = prefix + "label is too long (max 32)";
            return false;
        }
        if (has_forbidden(st.label)) {
            error_out = prefix + "label cannot contain | or newlines";
            return false;
        }
    }
    return true;
}

void WorkoutRunner::start(const Workout& workout, TimePoint now) {
    workout_ = workout;
    user_paused_ = false;
    auto_paused_ = false;
    step_index_ = 0;
    step_elapsed_s_ = 0.0;
    total_elapsed_s_ = 0.0;
    last_tick_ = now;
    status_ = workout_.steps.empty() ? WorkoutStatus::Idle : WorkoutStatus::Running;
}

void WorkoutRunner::stop() {
    workout_ = Workout{};
    status_ = WorkoutStatus::Idle;
    user_paused_ = false;
    auto_paused_ = false;
    step_index_ = 0;
    step_elapsed_s_ = 0.0;
    total_elapsed_s_ = 0.0;
}

void WorkoutRunner::set_user_paused(bool paused, TimePoint now) {
    if (!active()) return;
    user_paused_ = paused;
    last_tick_ = now; // paused/resumed spans don't accrue time
    status_ = (user_paused_ || auto_paused_) ? WorkoutStatus::Paused : WorkoutStatus::Running;
}

void WorkoutRunner::tick(TimePoint now, bool trainer_ready) {
    if (!active()) return;
    double dt = std::chrono::duration<double>(now - last_tick_).count();
    last_tick_ = now;
    if (dt < 0.0) dt = 0.0;
    // Never fast-forward a workout after an event-loop stall: cap a single
    // tick's advance. Worst case a stall loses a little time instead of
    // skipping steps.
    constexpr double kMaxTickAdvanceS = 1.0;
    if (dt > kMaxTickAdvanceS) dt = kMaxTickAdvanceS;

    auto_paused_ = !trainer_ready;
    if (user_paused_ || auto_paused_) {
        status_ = WorkoutStatus::Paused;
        return;
    }
    status_ = WorkoutStatus::Running;

    step_elapsed_s_ += dt;
    total_elapsed_s_ += dt;
    while (step_index_ < workout_.steps.size()) {
        const double dur = double(std::max(1, workout_.steps[step_index_].duration_s));
        if (step_elapsed_s_ < dur) break;
        step_elapsed_s_ -= dur;
        ++step_index_;
    }
    if (step_index_ >= workout_.steps.size()) {
        status_ = WorkoutStatus::Finished;
        user_paused_ = false;
        auto_paused_ = false;
        step_index_ = 0;
        step_elapsed_s_ = 0.0;
    }
}

WorkoutStepMode WorkoutRunner::target_mode() const {
    if (!active() || step_index_ >= workout_.steps.size()) return WorkoutStepMode::Erg;
    const auto mode = workout_.steps[step_index_].mode;
    return is_valid_mode(mode) ? mode : WorkoutStepMode::Erg;
}

int WorkoutRunner::target_power_w() const {
    if (!active() || step_index_ >= workout_.steps.size()) return 0;
    const auto& st = workout_.steps[step_index_];
    if (is_valid_mode(st.mode) && st.mode == WorkoutStepMode::Sim) return 0;
    const double dur = double(std::max(1, st.duration_s));
    const double frac = std::clamp(step_elapsed_s_ / dur, 0.0, 1.0);
    const double p =
        double(st.start_power_w) + double(st.end_power_w - st.start_power_w) * frac;
    return clampi(int(std::lround(p)), 0, kMaxPowerW);
}

int WorkoutRunner::target_grade_centi_pct() const {
    if (!active() || step_index_ >= workout_.steps.size()) return 0;
    const auto& st = workout_.steps[step_index_];
    if (!is_valid_mode(st.mode) || st.mode != WorkoutStepMode::Sim) return 0;
    const double dur = double(std::max(1, st.duration_s));
    const double frac = std::clamp(step_elapsed_s_ / dur, 0.0, 1.0);
    const double g = double(st.start_grade_centi_pct) +
                     double(st.end_grade_centi_pct - st.start_grade_centi_pct) * frac;
    return clampi(int(std::lround(g)), kMinSimGradeCentiPct, kMaxSimGradeCentiPct);
}

WorkoutSnapshot WorkoutRunner::snapshot() const {
    WorkoutSnapshot s;
    s.status = status_;
    if (status_ == WorkoutStatus::Paused) {
        s.pause_reason = user_paused_   ? WorkoutPauseReason::User
                         : auto_paused_ ? WorkoutPauseReason::Trainer
                                        : WorkoutPauseReason::None;
    }
    if (status_ == WorkoutStatus::Idle) return s;

    s.workout_id = workout_.id;
    s.workout_name = workout_.name;
    s.step_count = static_cast<uint8_t>(std::min<size_t>(workout_.steps.size(), 255));
    s.total_elapsed_s = static_cast<uint32_t>(
        total_elapsed_s_ <= 0.0 ? 0.0 : std::floor(total_elapsed_s_));

    if (status_ == WorkoutStatus::Finished) return s;

    if (step_index_ < workout_.steps.size()) {
        const auto& st = workout_.steps[step_index_];
        s.step_index = static_cast<uint8_t>(std::min<size_t>(step_index_, 255));
        s.step_label = st.label;
        s.step_duration_s = static_cast<uint16_t>(clampi(st.duration_s, 0, 65535));
        double remaining = double(st.duration_s) - step_elapsed_s_;
        if (remaining < 0.0) remaining = 0.0;
        s.step_remaining_s =
            static_cast<uint16_t>(clampi(int(std::ceil(remaining)), 0, 65535));
        s.target_mode = static_cast<uint8_t>(target_mode());
        s.target_power_w = static_cast<uint16_t>(target_power_w());
        s.target_grade_centi_pct =
            static_cast<int16_t>(target_grade_centi_pct());
        s.target_cadence_rpm = static_cast<uint8_t>(clampi(st.target_cadence_rpm, 0, 255));
        double total_remaining = remaining;
        for (size_t j = step_index_ + 1; j < workout_.steps.size(); ++j) {
            total_remaining += workout_.steps[j].duration_s;
        }
        const double rounded = std::ceil(total_remaining);
        s.workout_remaining_s = static_cast<uint32_t>(rounded < 0.0 ? 0.0 : rounded);
    }
    return s;
}

} // namespace caferide
