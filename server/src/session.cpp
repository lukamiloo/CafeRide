#include "session.hpp"

#include <chrono>
#include <cstdio>
#include <limits>
#include <string>

namespace caferide {
namespace {

uint16_t rd_u16(const uint8_t* p) {
    return static_cast<uint16_t>(p[0]) | (static_cast<uint16_t>(p[1]) << 8);
}

// Read a length-prefixed UTF-8 string from a payload, advancing offset.
bool read_str(const uint8_t* p, size_t len, size_t& off, std::string& out) {
    if (off + 1 > len) return false;
    const uint8_t n = p[off++];
    if (off + n > len) return false;
    out.assign(reinterpret_cast<const char*>(p + off), n);
    off += n;
    return true;
}

} // namespace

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
        return build_trainer_state(TRAINER_MODE_OFF, 0, TRAINER_CONTROL_UNAVAILABLE);
    }
    const uint8_t control_state =
        control->has_control()
            ? TRAINER_CONTROL_ACQUIRED
            : (control->control_available() ? TRAINER_CONTROL_AVAILABLE
                                            : TRAINER_CONTROL_UNAVAILABLE);
    return build_trainer_state(
        control->erg_active() ? TRAINER_MODE_ERG : TRAINER_MODE_OFF,
        static_cast<int16_t>(control->target_power()), control_state);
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
    if (len < 3) return;
    const uint8_t type = data[0];
    const size_t payload_len = size_t(data[1]) | (size_t(data[2]) << 8);
    if (len < 3 + payload_len) return;
    const uint8_t* p = data + 3;

    switch (type) {
        case MSG_SET_TARGET_POWER: {
            // Payload: mode:u8 (0=off, 1=ERG), target_w:i16.
            if (payload_len < 3) return;
            if (runner_.active()) {
                broadcast_error(ERR_WORKOUT_ACTIVE,
                                "workout active; stop the workout to control ERG manually");
                return;
            }
            const uint8_t mode = data[3];
            const int16_t target =
                static_cast<int16_t>(uint16_t(data[4]) | (uint16_t(data[5]) << 8));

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
            break;
        }

        case MSG_SCAN:
            if (auto* switcher = backend_.switcher()) switcher->request_scan();
            break;

        case MSG_SELECT_DEVICE: {
            // Payload: kind:u8 (0=trainer, 1=heart rate, 2=cadence), id_len:u8, id:bytes.
            if (payload_len < 2) return;
            const uint8_t kind = data[3];
            const uint8_t id_len = data[4];
            if (payload_len < 2 + size_t(id_len)) return;
            const std::string id(reinterpret_cast<const char*>(data + 5), id_len);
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
            break;
        }

        case MSG_SAVE_WORKOUT: {
            size_t off = 0;
            std::string id, name;
            if (!read_str(p, payload_len, off, id) || !read_str(p, payload_len, off, name) ||
                off + 1 > payload_len) {
                broadcast_error(ERR_WORKOUT_INVALID, "malformed workout");
                return;
            }
            const uint8_t count = p[off++];
            std::vector<WorkoutStep> steps;
            steps.reserve(count);
            for (uint8_t i = 0; i < count; ++i) {
                if (off + 7 > payload_len) { // duration, start, end (6) + cadence (1)
                    broadcast_error(ERR_WORKOUT_INVALID, "malformed workout");
                    return;
                }
                WorkoutStep st;
                st.duration_s = rd_u16(p + off);
                off += 2;
                st.start_power_w = rd_u16(p + off);
                off += 2;
                st.end_power_w = rd_u16(p + off);
                off += 2;
                st.target_cadence_rpm = p[off++];
                if (!read_str(p, payload_len, off, st.label)) {
                    broadcast_error(ERR_WORKOUT_INVALID, "malformed workout");
                    return;
                }
                steps.push_back(std::move(st));
            }

            Workout candidate;
            candidate.id = id;
            candidate.name = name;
            candidate.steps = steps;
            std::string err;
            if (!validate_workout(candidate, err)) {
                broadcast_error(ERR_WORKOUT_INVALID, err);
                return;
            }
            if (id.empty()) {
                auto created = workouts_.create(name, steps);
                std::printf("[caferide] workout created: %s (%s)\n", created.id.c_str(),
                            name.c_str());
            } else if (!workouts_.update(id, name, steps)) {
                broadcast_error(ERR_WORKOUT_NOT_FOUND, "workout not found");
                return;
            }
            broadcast_workout_list();
            break;
        }

        case MSG_DELETE_WORKOUT: {
            size_t off = 0;
            std::string id;
            if (!read_str(p, payload_len, off, id)) {
                broadcast_error(ERR_WORKOUT_INVALID, "malformed workout id");
                return;
            }
            if (!workouts_.remove(id)) {
                broadcast_error(ERR_WORKOUT_NOT_FOUND, "workout not found");
                return;
            }
            broadcast_workout_list();
            break;
        }

        case MSG_START_WORKOUT: {
            size_t off = 0;
            std::string id;
            if (!read_str(p, payload_len, off, id)) {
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
            last_step_applied_ = -1;
            std::printf("[caferide] workout started: %s (%s)\n", workout->id.c_str(),
                        workout->name.c_str());
            break;
        }

        case MSG_STOP_WORKOUT:
            runner_.stop();
            break;

        case MSG_SET_WORKOUT_PAUSED: {
            if (payload_len < 1) return;
            runner_.set_user_paused(p[0] != 0, std::chrono::steady_clock::now());
            break;
        }

        default:
            break;
    }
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

    // ---- Workout runner: advance time, apply the current step's ERG target ----
    auto* control = backend_.control();
    const auto now = std::chrono::steady_clock::now();
    const bool trainer_ready = now_connected && control && control->control_available();
    runner_.tick(now, trainer_ready);

    if (runner_.active() && control && trainer_ready) {
        const WorkoutSnapshot snap = runner_.snapshot();
        const int desired = runner_.target_power_w();
        const bool step_changed = snap.step_index != last_step_applied_;
        const bool time_ok =
            std::chrono::duration_cast<std::chrono::milliseconds>(now - last_target_apply_)
                .count() >= 500;
        bool want = false;
        if (desired != last_target_sent_) {
            // New target (ramp tick or step boundary): immediate on a step change,
            // otherwise throttled so ramps don't flood the BLE control point.
            want = step_changed || time_ok;
        } else if (control->has_control() && control->target_power() != desired) {
            // Worker hasn't reflected the target yet (or a write failed): retry
            // at a bounded rate.
            want = time_ok;
        }
        if (want) {
            control->set_target_power(desired);
            last_target_sent_ = desired;
            last_target_apply_ = now;
        }
        last_step_applied_ = snap.step_index;
    } else if (!trainer_ready) {
        // Auto-paused (disconnected / no control): re-apply when ready again.
        last_target_sent_ = std::numeric_limits<int>::min();
        last_step_applied_ = -1;
    }

    if (control && was_workout_active_ && !runner_.active()) {
        // The workout ended or was stopped: release resistance once.
        control->release_control();
        last_target_sent_ = std::numeric_limits<int>::min();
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
