// CafeRide backend entry point.
//
// Resolves a sensor backend, then broadcasts SENSOR_DATA frames and handles
// ERG control requests over the WebSocket protocol.
#include "device_switcher.hpp"
#include "protocol.hpp"
#include "sensor_factory.hpp"
#include "trainer_control.hpp"
#include "ws_server.hpp"
#include <array>
#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <string>
#include <string_view>

namespace {

std::atomic<bool> g_running{true};
caferide::WebSocketServer* g_server = nullptr;

void handle_signal(int) {
    g_running = false;
    if (g_server) g_server->stop();
}

// The names are fixed, so a table beats a string if-chain. A switch cannot be
// used here because the key is a string, not an enum.
uint8_t metric_for(std::string_view name) {
    struct Entry {
        std::string_view name;
        uint8_t metric;
    };
    static constexpr std::array<Entry, 6> kMetrics{{
        {"Power", caferide::METRIC_POWER},
        {"Heart Rate", caferide::METRIC_HEART_RATE},
        {"Cadence", caferide::METRIC_CADENCE},
        {"Speed", caferide::METRIC_SPEED},
        {"Distance", caferide::METRIC_DISTANCE},
        {"Energy", caferide::METRIC_ENERGY},
    }};

    for (const auto& entry : kMetrics) {
        if (entry.name == name) return entry.metric;
    }
    return 0xFF; // unknown
}

void print_usage(const char* argv0) {
    std::printf(
        "Usage: %s [options] [port]\n"
        "\n"
        "  --port <n>        WebSocket port (default 9002)\n"
        "  --mock            force the mock sensor source (same as --backend mock)\n"
        "  --backend <name>  sensor backend: ble or mock (default auto)\n"
        "  --device <text>   trainer identifier/address substring\n"
        "  --hr <text>       heart-rate strap identifier/address substring\n"
        "  --scan <seconds>  BLE scan duration (default 5)\n"
        "  -h, --help        this message\n",
        argv0);
}

} // namespace

int main(int argc, char** argv) {
    // Line-buffer stdout so logs are visible immediately even when redirected
    // to a file or pipe (block buffering hides output until the buffer fills).
    std::setvbuf(stdout, nullptr, _IOLBF, 0);

    // Default port 9002; allow --port or a bare numeric first argument.
    uint16_t port = 9002;
    caferide::SensorOptions sensor_options;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        auto value = [&](const char* name) -> std::string {
            if (i + 1 >= argc) {
                std::fprintf(stderr, "error: %s needs a value\n", name);
                std::exit(2);
            }
            return argv[++i];
        };

        if (arg == "--mock") {
            sensor_options.backend = "mock";
        } else if (arg == "--backend") {
            sensor_options.backend = value("--backend");
        } else if (arg == "--port") {
            const int p = std::atoi(value("--port").c_str());
            if (p > 0 && p < 65536) port = uint16_t(p);
        } else if (arg == "--device") {
            sensor_options.ble.trainer_id = value("--device");
        } else if (arg == "--hr") {
            sensor_options.ble.hr_id = value("--hr");
        } else if (arg == "--scan") {
            const int s = std::atoi(value("--scan").c_str());
            if (s > 0) sensor_options.ble.scan_ms = s * 1000;
        } else if (arg == "-h" || arg == "--help") {
            print_usage(argv[0]);
            return 0;
        } else {
            const int p = std::atoi(arg.c_str());
            if (p > 0 && p < 65536) {
                port = uint16_t(p);
            } else {
                std::fprintf(stderr, "error: unknown argument %s\n", arg.c_str());
                print_usage(argv[0]);
                return 2;
            }
        }
    }

    std::signal(SIGINT, handle_signal);
    std::signal(SIGTERM, handle_signal);

    auto runtime = caferide::create_sensor_runtime(sensor_options);
    auto& source = runtime.source;
    if (!source) {
        std::fprintf(stderr, "failed to create a sensor source\n");
        return 1;
    }
    std::printf("[caferide] sensor source: %s%s\n", runtime.backend.c_str(),
                runtime.fell_back ? " (fallback)" : "");

    if (!source->start()) {
        std::fprintf(stderr, "failed to start sensor source\n");
        return 1;
    }

    caferide::WebSocketServer server(port);
    g_server = &server;
    if (!server.start()) {
        std::fprintf(stderr, "failed to start WebSocket server on port %u\n", port);
        return 1;
    }

    // The sensor table is static: reference it, don't copy it per tick.
    const auto& sensor_infos = source->sensors();
    const auto started = std::chrono::steady_clock::now();

    // The factory already resolved whether this source can drive resistance or
    // switch devices.
    auto* control = runtime.control;
    auto* switcher = runtime.switcher;

    // Current trainer state as a ready-to-send frame. Read-only sources report
    // mode=off and control=unavailable so the UI can disable ERG cleanly.
    auto trainer_state = [&]() -> std::vector<uint8_t> {
        if (!control) {
            return caferide::build_trainer_state(caferide::TRAINER_MODE_OFF, 0,
                                                 caferide::TRAINER_CONTROL_UNAVAILABLE);
        }
        const uint8_t control_state =
            control->has_control()
                ? caferide::TRAINER_CONTROL_ACQUIRED
                : (control->control_available() ? caferide::TRAINER_CONTROL_AVAILABLE
                                                : caferide::TRAINER_CONTROL_UNAVAILABLE);
        return caferide::build_trainer_state(
            control->erg_active() ? caferide::TRAINER_MODE_ERG : caferide::TRAINER_MODE_OFF,
            static_cast<int16_t>(control->target_power()), control_state);
    };

    // Send the sensor table and trainer state to every client as soon as it
    // finishes the WebSocket handshake, so the UI can label metrics and show
    // the current ERG target before the next data tick.
    server.set_on_connect([&](int fd) {
        auto list = caferide::build_sensor_list(sensor_infos);
        server.send_to(fd, list.data(), list.size());
        auto state = trainer_state();
        if (!state.empty()) server.send_to(fd, state.data(), state.size());
        if (switcher) {
            auto dl = caferide::build_device_list(switcher->devices());
            server.send_to(fd, dl.data(), dl.size());
        }
    });

    server.set_on_message([&](int /*fd*/, const uint8_t* data, size_t len) {
        if (len < 3) return;
        const uint8_t type = data[0];
        const size_t payload_len = size_t(data[1]) | (size_t(data[2]) << 8);
        if (len < 3 + payload_len) return;

        auto send_error = [&](uint16_t code, const std::string& message) {
            auto err = caferide::build_error(code, message);
            server.broadcast(err.data(), err.size());
        };

        switch (type) {
            case caferide::MSG_SET_TARGET_POWER: {
                // Payload: mode:u8 (0=off, 1=ERG), target_w:i16.
                if (payload_len < 3) return;
                const uint8_t mode = data[3];
                const int16_t target =
                    static_cast<int16_t>(uint16_t(data[4]) | (uint16_t(data[5]) << 8));

                if (!control) {
                    send_error(caferide::ERR_TRAINER_CONTROL, "trainer control unavailable");
                    return;
                }
                if (!control->control_available()) {
                    send_error(caferide::ERR_TRAINER_CONTROL,
                               "trainer does not expose ERG control");
                    return;
                }
                switch (mode) {
                    case caferide::TRAINER_MODE_ERG:
                        control->set_target_power(target);
                        break;
                    case caferide::TRAINER_MODE_OFF:
                    default:
                        control->release_control();
                        break;
                }
                break;
            }

            case caferide::MSG_SCAN:
                if (switcher) switcher->request_scan();
                break;

            case caferide::MSG_SELECT_DEVICE: {
                // Payload: kind:u8 (0=trainer, 1=heart rate), id_len:u8, id:bytes.
                if (payload_len < 2) return;
                const uint8_t kind = data[3];
                const uint8_t id_len = data[4];
                if (payload_len < 2 + size_t(id_len)) return;
                const std::string id(reinterpret_cast<const char*>(data + 5), id_len);
                const auto dkind = kind == 0 ? caferide::DeviceKind::Trainer
                                             : caferide::DeviceKind::HeartRate;

                if (!switcher) {
                    send_error(caferide::ERR_BLE_UNAVAILABLE, "device switching unavailable");
                    return;
                }
                // Switching drops the connection, so leave ERG off regardless.
                if (control) control->release_control();
                if (!switcher->select(id, dkind)) {
                    send_error(caferide::ERR_BLE_CONNECT, "unknown device");
                }
                break;
            }

            default:
                break;
        }
    });

    std::printf("[caferide] broadcasting at 10 Hz\n");

    // Broadcast TRAINER_STATE only when it changes, plus a slow refresh so a
    // client that reconnects out of band still converges.
    std::vector<uint8_t> last_state;

    // Broadcast DEVICE_LIST only when it changes (a fresh scan or a connect/
    // disconnect flips a device's "connected" flag).
    std::vector<uint8_t> last_devices;

    // A sleeping trainer is a normal state, not an error. Announce the
    // transition once instead of every tick so the UI and logs stay quiet.
    bool was_connected = source->is_connected();

    // Single-threaded event loop: the server polls for client activity and
    // fires on_tick at 10 Hz to push a fresh SENSOR_DATA frame.
    server.run([&]() {
        static int ticks = 0;
        ++ticks;

        const bool now_connected = source->is_connected();
        if (now_connected) {
            std::vector<caferide::SensorSample> samples;
            samples.reserve(sensor_infos.size());
            for (const auto& s : sensor_infos) {
                const uint8_t metric = metric_for(s.name);
                if (metric == 0xFF) continue; // unknown sensor name
                float value = 0.f;
                uint32_t ts = 0;
                if (source->latest(s.id, metric, value, ts)) {
                    samples.push_back({s.id, metric, value, ts});
                }
            }
            if (!samples.empty()) {
                auto frame = caferide::build_sensor_data(samples);
                server.broadcast(frame.data(), frame.size());
            }
        } else if (was_connected) {
            auto frame = caferide::build_error(
                caferide::ERR_SENSOR_DISCONNECTED, "sensor source disconnected");
            server.broadcast(frame.data(), frame.size());
        }
        was_connected = now_connected;

        // Push trainer state whenever it changes, plus once a second so a
        // client that started mid-session converges.
        auto state = trainer_state();
        if (!state.empty() && (state != last_state || ticks % 10 == 0)) {
            server.broadcast(state.data(), state.size());
            last_state = std::move(state);
        }

        // Push the device list whenever it changes (new scan, switch, etc.).
        if (switcher) {
            auto dl = caferide::build_device_list(switcher->devices());
            if (dl != last_devices) {
                server.broadcast(dl.data(), dl.size());
                last_devices = std::move(dl);
            }
        }

        // Heartbeat once per second (10 ticks at 10 Hz).
        if (ticks % 10 == 0) {
            auto uptime = std::chrono::duration_cast<std::chrono::seconds>(
                              std::chrono::steady_clock::now() - started).count();
            auto frame = caferide::build_heartbeat(static_cast<uint32_t>(uptime));
            server.broadcast(frame.data(), frame.size());
            std::printf("[caferide] uptime %us\n", static_cast<unsigned>(uptime));
        }
    }, 10);

    source->stop();
    std::printf("[caferide] shut down\n");
    return 0;
}