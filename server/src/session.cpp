#include "session.hpp"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <limits>
#include <string>

namespace caferide {

Session::Session(WebSocketServer& server, Backend backend)
    : server_(server),
      backend_(std::move(backend)),
      sensors_(backend_.source().sensors()),
      started_(std::chrono::steady_clock::now()) {
    workouts_.load();
}

bool Session::start() {
    std::printf("[caferide] sensor source: %s%s\n", backend_.name().c_str(),
                backend_.fell_back() ? " (fallback)" : "");
    std::printf("[caferide] workouts loaded: %zu\n", workouts_.all().size());
    return backend_.source().start();
}

void Session::stop() {
    backend_.source().stop();
}

std::vector<uint8_t> Session::trainer_state() {
    auto* control = backend_.control();
    if (!control) {
        return build_trainer_state(TRAINER_MODE_OFF, 0, TRAINER_CONTROL_UNAVAILABLE,
                                   0);
    }
    const uint8_t control_state =
        control->has_control()
            ? TRAINER_CONTROL_ACQUIRED
            : (control->control_available() ? TRAINER_CONTROL_AVAILABLE
                                            : TRAINER_CONTROL_UNAVAILABLE);
    // ERG wins over simulation if both are somehow active; target power is
    // reported only in ERG, and sim grade only in SIM.
    if (control->erg_active()) {
        return build_trainer_state(
            TRAINER_MODE_ERG, static_cast<int16_t>(control->target_power()),
            control_state, 0);
    }
    if (control->sim_active()) {
        return build_trainer_state(
            TRAINER_MODE_SIM, 0, control_state,
            static_cast<int16_t>(control->sim_grade_centi_pct()));
    }
    return build_trainer_state(TRAINER_MODE_OFF, 0, control_state, 0);
}

void Session::broadcast_error(uint16_t code, const std::string& message) {
    auto err = build_error(code, message);
    server_.broadcast(err.data(), err.size());
}

void Session::broadcast_workout_list() {
    auto wl = build_workout_list(workouts_.all());
    server_.broadcast(wl.data(), wl.size());
}

void Session::on_connect(int fd) {
    auto list = build_sensor_list(sensors_);
    server_.send_to(fd, list.data(), list.size());
    auto state = trainer_state();
    server_.send_to(fd, state.data(), state.size());
    if (auto* switcher = backend_.switcher()) {
        auto dl = build_device_list(switcher->devices());
        server_.send_to(fd, dl.data(), dl.size());
    }
    auto wl = build_workout_list(workouts_.all());
    server_.send_to(fd, wl.data(), wl.size());
    auto ws = build_workout_state(runner_.snapshot());
    server_.send_to(fd, ws.data(), ws.size());
}

void Session::on_message(const uint8_t* data, size_t len) {
    if (!data || len < 3) return;
    const auto frame = parse_frame(std::span<const uint8_t>(data, len));
    if (!frame) return;

    using Handler = void (Session::*)(ByteReader&);
    struct Entry {
        uint8_t type;
        Handler handler;
    };
    static constexpr Entry kHandlers[] = {
        {MSG_SET_TARGET_POWER, &Session::on_set_target_power},
        {MSG_SET_TRAINER_SIM, &Session::on_set_trainer_sim},
        {MSG_SCAN, &Session::on_scan},
        {MSG_SELECT_DEVICE, &Session::on_select_device},
        {MSG_SAVE_WORKOUT, &Session::on_save_workout},
        {MSG_DELETE_WORKOUT, &Session::on_delete_workout},
        {MSG_START_WORKOUT, &Session::on_start_workout},
        {MSG_STOP_WORKOUT, &Session::on_stop_workout},
        {MSG_SET_WORKOUT_PAUSED, &Session::on_set_workout_paused},
    };

    ByteReader in(frame->payload);
    for (const auto& entry : kHandlers) {
        if (entry.type == frame->type) {
            (this->*entry.handler)(in);
            return;
        }
    }
}

void Session::on_set_target_power(ByteReader& in) {
    // Payload: mode:u8 (0=off, 1=ERG), target_w:i16.
    uint8_t mode = 0;
    int16_t target = 0;
    if (!in.read_u8(mode) || !in.read_i16(target)) return;
    if (runner_.active()) {
        broadcast_error(ERR_WORKOUT_ACTIVE,
                        "workout active; stop the workout to control ERG manually");
        return;
    }

    auto* control = backend_.control();
    if (!control) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer control unavailable");
        return;
    }
    if (!control->control_available()) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer does not expose ERG control");
        return;
    }
    switch (mode) {
        case TRAINER_MODE_ERG:
            control->set_target_power(target);
            break;
        case TRAINER_MODE_OFF:
        default:
            control->release_control();
            break;
    }
}

void Session::on_set_trainer_sim(ByteReader& in) {
    // Payload: grade_centi_pct:i16 (0.01 % units, clamped to ±20 %).
    int16_t grade = 0;
    if (!in.read_i16(grade)) return;
    if (runner_.active()) {
        broadcast_error(ERR_WORKOUT_ACTIVE,
                        "workout active; stop the workout to control trainer "
                        "resistance");
        return;
    }

    auto* control = backend_.control();
    if (!control) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer control unavailable");
        return;
    }
    if (!control->control_available()) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer does not expose ERG control");
        return;
    }
    const int clamped =
        std::clamp(static_cast<int>(grade), -2000, 2000);
    control->set_simulation(clamped);
}

void Session::on_scan(ByteReader&) {
    if (auto* switcher = backend_.switcher()) switcher->request_scan();
}

void Session::on_select_device(ByteReader& in) {
    // Payload: kind:u8 (0=trainer, 1=heart rate, 2=cadence), id_len:u8, id:bytes.
    uint8_t kind = 0;
    std::string id;
    if (!in.read_u8(kind) || !in.read_str8(id)) return;
    const DeviceKind dkind = kind == 0   ? DeviceKind::Trainer
                             : kind == 1 ? DeviceKind::HeartRate
                                         : DeviceKind::Cadence;

    auto* switcher = backend_.switcher();
    if (!switcher) {
        broadcast_error(ERR_BLE_UNAVAILABLE, "device switching unavailable");
        return;
    }
    // Only replacing the trainer drops ERG control. Switching HR or
    // cadence leaves the trainer and any active ERG target untouched.
    if (dkind == DeviceKind::Trainer) {
        if (auto* control = backend_.control()) control->release_control();
    }
    if (!switcher->select(id, dkind)) {
        broadcast_error(ERR_BLE_CONNECT, "unknown device");
    }
}

void Session::on_save_workout(ByteReader& in) {
    std::string id, name;
    uint8_t count = 0;
    if (!in.read_str8(id) || !in.read_str8(name) || !in.read_u8(count)) {
        broadcast_error(ERR_WORKOUT_INVALID, "malformed workout");
        return;
    }
    std::vector<WorkoutStep> steps;
    steps.reserve(count);
    for (uint8_t i = 0; i < count; ++i) {
        WorkoutStep st;
        uint16_t duration = 0;
        uint16_t start = 0;
        uint16_t end = 0;
        uint8_t cadence = 0;
        uint8_t mode = 0;
        int16_t start_grade = 0;
        int16_t end_grade = 0;
        if (!in.read_u16(duration) || !in.read_u16(start) || !in.read_u16(end) ||
            !in.read_u8(cadence) || !in.read_u8(mode) ||
            !in.read_i16(start_grade) || !in.read_i16(end_grade) ||
            !in.read_str8(st.label)) {
            broadcast_error(ERR_WORKOUT_INVALID, "malformed workout");
            return;
        }
        st.duration_s = duration;
        st.start_power_w = start;
        st.end_power_w = end;
        st.target_cadence_rpm = cadence;
        st.mode = static_cast<WorkoutStepMode>(mode);
        st.start_grade_centi_pct = start_grade;
        st.end_grade_centi_pct = end_grade;
        steps.push_back(std::move(st));
    }

    Workout candidate;
    candidate.id = id;
    candidate.name = name;
    candidate.steps = steps;
    // Optional trailing classification block (category, difficulty, description).
    // Legacy clients omit it entirely and the workout keeps General / Moderate.
    if (in.remaining() > 0) {
        uint8_t category = 0;
        uint8_t difficulty = 0;
        if (!in.read_u8(category) || !in.read_u8(difficulty)) {
            broadcast_error(ERR_WORKOUT_INVALID, "malformed workout metadata");
            return;
        }
        candidate.category = static_cast<WorkoutCategory>(category);
        candidate.difficulty = static_cast<WorkoutDifficulty>(difficulty);
        if (in.remaining() > 0 && !in.read_str8(candidate.description)) {
            broadcast_error(ERR_WORKOUT_INVALID, "malformed workout description");
            return;
        }
    }
    std::string err;
    if (!validate_workout(candidate, err)) {
        broadcast_error(ERR_WORKOUT_INVALID, err);
        return;
    }
    if (id.empty()) {
        auto created = workouts_.create(name, steps, candidate.category,
                                        candidate.difficulty,
                                        candidate.description);
        std::printf("[caferide] workout created: %s (%s)\n", created.id.c_str(),
                    name.c_str());
    } else if (!workouts_.update(id, name, steps, candidate.category,
                                 candidate.difficulty, candidate.description)) {
        broadcast_error(ERR_WORKOUT_NOT_FOUND, "workout not found");
        return;
    }
    broadcast_workout_list();
}

void Session::on_delete_workout(ByteReader& in) {
    std::string id;
    if (!in.read_str8(id)) {
        broadcast_error(ERR_WORKOUT_INVALID, "malformed workout id");
        return;
    }
    if (!workouts_.remove(id)) {
        broadcast_error(ERR_WORKOUT_NOT_FOUND, "workout not found");
        return;
    }
    broadcast_workout_list();
}

void Session::on_start_workout(ByteReader& in) {
    std::string id;
    if (!in.read_str8(id)) {
        broadcast_error(ERR_WORKOUT_INVALID, "malformed workout id");
        return;
    }
    auto workout = workouts_.find(id);
    if (!workout) {
        broadcast_error(ERR_WORKOUT_NOT_FOUND, "workout not found");
        return;
    }
    auto* control = backend_.control();
    if (!control) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer control unavailable");
        return;
    }
    if (!control->control_available()) {
        broadcast_error(ERR_TRAINER_CONTROL, "trainer does not expose ERG control");
        return;
    }
    runner_.start(*workout, std::chrono::steady_clock::now());
    last_target_sent_ = std::numeric_limits<int>::min();
    last_target_mode_ = -1;
    last_step_applied_ = -1;
    std::printf("[caferide] workout started: %s (%s)\n", workout->id.c_str(),
                workout->name.c_str());
}

void Session::on_stop_workout(ByteReader&) {
    runner_.stop();
}

void Session::on_set_workout_paused(ByteReader& in) {
    uint8_t paused = 0;
    if (!in.read_u8(paused)) return;
    runner_.set_user_paused(paused != 0, std::chrono::steady_clock::now());
}

void Session::on_tick() {
    ++ticks_;

    auto& source = backend_.source();

    const bool now_connected = source.is_connected();
    if (now_connected) {
        std::vector<SensorSample> samples;
        samples.reserve(sensors_.size());
        for (const auto& s : sensors_) {
            float value = 0.f;
            uint32_t ts = 0;
            if (source.latest(s.id, s.metric, value, ts)) {
                samples.push_back({s.id, s.metric, value, ts});
            }
        }
        if (!samples.empty()) {
            auto frame = build_sensor_data(samples);
            server_.broadcast(frame.data(), frame.size());
        }
    } else if (was_connected_) {
        // A sleeping trainer is a normal state, not an error. Announce the
        // transition once instead of every tick so the UI and logs stay quiet.
        broadcast_error(ERR_SENSOR_DISCONNECTED, "sensor source disconnected");
    }
    was_connected_ = now_connected;

    // ---- Workout runner: advance time, apply the current step's ERG power or SIM grade ----
    auto* control = backend_.control();
    const auto now = std::chrono::steady_clock::now();
    const bool trainer_ready = now_connected && control && control->control_available();
    runner_.tick(now, trainer_ready);

    if (runner_.active() && control && trainer_ready) {
        const WorkoutSnapshot snap = runner_.snapshot();
        const bool sim_mode = snap.target_mode == WORKOUT_STEP_MODE_SIM;
        const int desired_mode = sim_mode ? WORKOUT_STEP_MODE_SIM : WORKOUT_STEP_MODE_ERG;
        const int desired =
            sim_mode ? static_cast<int>(snap.target_grade_centi_pct)
                     : static_cast<int>(snap.target_power_w);
        const bool step_changed = snap.step_index != last_step_applied_;
        const bool mode_changed = desired_mode != last_target_mode_;
        const bool target_changed = mode_changed || desired != last_target_sent_;
        const bool time_ok =
            std::chrono::duration_cast<std::chrono::milliseconds>(now - last_target_apply_)
                .count() >= 500;
        // Does the trainer already reflect this exact mode + target? ERG 0 W
        // maps to released/off; SIM 0 % is a real simulation target.
        const bool trainer_matches =
            sim_mode
                ? (control->sim_active() && !control->erg_active() &&
                   control->sim_grade_centi_pct() == desired)
                : (desired > 0
                       ? (control->erg_active() && !control->sim_active() &&
                          control->target_power() == desired)
                       : (!control->erg_active() && !control->sim_active() &&
                          control->target_power() == 0));
        bool want = false;
        if (target_changed) {
            // New target or mode (ramp tick, step boundary, ERG<->SIM): apply
            // immediately on a step change, otherwise throttle so ramps don't
            // flood the BLE control point.
            want = step_changed || time_ok;
        } else if (!trainer_matches) {
            // Worker hasn't reflected the target yet (or a write failed): retry
            // at a bounded rate.
            want = time_ok;
        }
        if (want) {
            if (sim_mode) {
                control->set_simulation(desired);
            } else {
                control->set_target_power(desired);
            }
            last_target_mode_ = desired_mode;
            last_target_sent_ = desired;
            last_target_apply_ = now;
        }
        last_step_applied_ = snap.step_index;
    } else if (!trainer_ready) {
        // Auto-paused (disconnected / no control): re-apply when ready again.
        last_target_sent_ = std::numeric_limits<int>::min();
        last_target_mode_ = -1;
        last_step_applied_ = -1;
    }

    if (control && was_workout_active_ && !runner_.active()) {
        // The workout ended or was stopped: release resistance once.
        control->release_control();
        last_target_sent_ = std::numeric_limits<int>::min();
        last_target_mode_ = -1;
        last_step_applied_ = -1;
    }
    was_workout_active_ = runner_.active();

    // Trainer state on change, plus once a second so a client that started
    // mid-session still converges.
    auto state = trainer_state();
    if (state != last_state_ || ticks_ % 10 == 0) {
        server_.broadcast(state.data(), state.size());
        last_state_ = std::move(state);
    }

    // Device list on change (new scan, switch, connect/disconnect).
    if (auto* switcher = backend_.switcher()) {
        auto dl = build_device_list(switcher->devices());
        if (dl != last_devices_) {
            server_.broadcast(dl.data(), dl.size());
            last_devices_ = std::move(dl);
        }
    }

    // Workout state on change, plus once a second while running (countdown).
    auto ws = build_workout_state(runner_.snapshot());
    if (ws != last_workout_state_ ||
        (runner_.status() == WorkoutStatus::Running && ticks_ % 10 == 0)) {
        server_.broadcast(ws.data(), ws.size());
        last_workout_state_ = std::move(ws);
    }

    // Heartbeat once per second.
    if (ticks_ % 10 == 0) {
        auto uptime = std::chrono::duration_cast<std::chrono::seconds>(
                          std::chrono::steady_clock::now() - started_).count();
        auto frame = build_heartbeat(static_cast<uint32_t>(uptime));
        server_.broadcast(frame.data(), frame.size());
        std::printf("[caferide] uptime %us\n", static_cast<unsigned>(uptime));
    }
}

} // namespace caferide
