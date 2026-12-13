#include "session.hpp"

#include <cstdio>
#include <string>

namespace caferide {

Session::Session(WebSocketServer& server, Backend backend)
    : server_(server),
      backend_(std::move(backend)),
      sensors_(backend_.source().sensors()),
      started_(std::chrono::steady_clock::now()) {}

bool Session::start() {
    std::printf("[caferide] sensor source: %s%s\n", backend_.name().c_str(),
                backend_.fell_back() ? " (fallback)" : "");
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

void Session::on_connect(int fd) {
    auto list = build_sensor_list(sensors_);
    server_.send_to(fd, list.data(), list.size());
    auto state = trainer_state();
    server_.send_to(fd, state.data(), state.size());
    if (auto* switcher = backend_.switcher()) {
        auto dl = build_device_list(switcher->devices());
        server_.send_to(fd, dl.data(), dl.size());
    }
}

void Session::on_message(const uint8_t* data, size_t len) {
    if (len < 3) return;
    const uint8_t type = data[0];
    const size_t payload_len = size_t(data[1]) | (size_t(data[2]) << 8);
    if (len < 3 + payload_len) return;

    switch (type) {
        case MSG_SET_TARGET_POWER: {
            // Payload: mode:u8 (0=off, 1=ERG), target_w:i16.
            if (payload_len < 3) return;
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
            // Payload: kind:u8 (0=trainer, 1=heart rate), id_len:u8, id:bytes.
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
            // Switching drops the connection, so leave ERG off regardless.
            if (auto* control = backend_.control()) control->release_control();
            if (!switcher->select(id, dkind)) {
                broadcast_error(ERR_BLE_CONNECT, "unknown device");
            }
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
