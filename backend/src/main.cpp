// CafeRide backend entry point.
//
// Wires the mock sensor source to the WebSocket server and broadcasts a
// SENSOR_DATA frame on a fixed tick.
#include "protocol.hpp"
#include "sensors.hpp"
#include "ws_server.hpp"

#include <atomic>
#include <csignal>
#include <cstdlib>
#include <cstdio>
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

    std::printf("[caferide] broadcasting at 10 Hz\n");

    // Single-threaded event loop: the server polls for client activity and
    // fires on_tick at 10 Hz to push a fresh SENSOR_DATA frame.
    server.run([&]() {
        std::vector<caferide::SensorSample> samples;
        samples.reserve(source.sensors().size());
        for (const auto& s : source.sensors()) {
            float value = 0.f;
            uint32_t ts = 0;
            if (source.latest(s.id, metric_for(s.name), value, ts)) {
                samples.push_back({s.id, metric_for(s.name), value, ts});
            }
        }

        if (!samples.empty()) {
            auto frame = caferide::build_sensor_data(samples);
            // Broadcast every tick, but only log once per second to avoid
            // flooding stdout at 10 Hz.
            static int ticks = 0;
            if (++ticks % 10 == 0)
                std::printf("[caferide] broadcasting %zu samples (%zu bytes)\n",
                            samples.size(), frame.size());
            server.broadcast(frame.data(), frame.size());
        }
    }, 10);

    source.stop();
    std::printf("[caferide] shut down\n");
    return 0;
}