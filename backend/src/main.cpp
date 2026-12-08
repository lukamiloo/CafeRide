// CafeRide backend entry point.
//
// Wires the mock sensor source to the WebSocket server and broadcasts a
// SENSOR_DATA frame on a fixed tick.
#include "protocol.hpp"
#include "sensors.hpp"
#include "ws_server.hpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <string>

namespace {

std::atomic<bool> g_running{true};
caferide::WebSocketServer* g_server = nullptr;

void handle_signal(int) {
    g_running = false;
    if (g_server) g_server->stop();
}

// Map a human-readable sensor name to a metric code.
uint8_t metric_for(const std::string& name) {
    if (name == "Power")      return caferide::METRIC_POWER;
    if (name == "Heart Rate") return caferide::METRIC_HEART_RATE;
    if (name == "Cadence")    return caferide::METRIC_CADENCE;
    if (name == "Speed")      return caferide::METRIC_SPEED;
    if (name == "Distance")   return caferide::METRIC_DISTANCE;
    if (name == "Energy")     return caferide::METRIC_ENERGY;
    return 0xFF; // unknown
}

} // namespace

int main(int argc, char** argv) {
    // Line-buffer stdout so logs are visible immediately even when redirected
    // to a file or pipe (block buffering hides output until the buffer fills).
    std::setvbuf(stdout, nullptr, _IOLBF, 0);

    // Default port 9002; allow override via first CLI arg.
    uint16_t port = 9002;
    if (argc > 1) {
        int p = std::atoi(argv[1]);
        if (p > 0 && p < 65536) port = uint16_t(p);
    }

    std::signal(SIGINT, handle_signal);
    std::signal(SIGTERM, handle_signal);

    caferide::MockSensorSource source;
    if (!source.start()) {
        std::fprintf(stderr, "failed to start sensor source\n");
        return 1;
    }

    caferide::WebSocketServer server(port);
    g_server = &server;
    if (!server.start()) {
        std::fprintf(stderr, "failed to start WebSocket server on port %u\n", port);
        return 1;
    }

    // Cache the sensor table once: it is used both for SENSOR_LIST (sent to
    // each new client) and for the per-tick poll.
    const auto sensor_infos = source.sensors();
    const auto started = std::chrono::steady_clock::now();

    // Send the sensor table to every client as soon as it finishes the
    // WebSocket handshake, so the UI can label metrics before data arrives.
    server.set_on_connect([&](int fd) {
        auto frame = caferide::build_sensor_list(sensor_infos);
        server.send_to(fd, frame.data(), frame.size());
    });

    std::printf("[caferide] broadcasting at 10 Hz\n");

    // Single-threaded event loop: the server polls for client activity and
    // fires on_tick at 10 Hz to push a fresh SENSOR_DATA frame.
    server.run([&]() {
        static int ticks = 0;
        static auto last_error = std::chrono::steady_clock::time_point{};
        ++ticks;

        if (source.is_connected()) {
            std::vector<caferide::SensorSample> samples;
            samples.reserve(sensor_infos.size());
            for (const auto& s : sensor_infos) {
                const uint8_t metric = metric_for(s.name);
                if (metric == 0xFF) continue; // unknown sensor name
                float value = 0.f;
                uint32_t ts = 0;
                if (source.latest(s.id, metric, value, ts)) {
                    samples.push_back({s.id, metric, value, ts});
                }
            }
            if (!samples.empty()) {
                auto frame = caferide::build_sensor_data(samples);
                server.broadcast(frame.data(), frame.size());
            }
        } else {
            // Rate-limit the disconnect notice to once per second.
            auto now = std::chrono::steady_clock::now();
            if (now - last_error >= std::chrono::seconds(1)) {
                auto frame = caferide::build_error(
                    caferide::ERR_SENSOR_DISCONNECTED, "sensor source disconnected");
                server.broadcast(frame.data(), frame.size());
                last_error = now;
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

    source.stop();
    std::printf("[caferide] shut down\n");
    return 0;
}