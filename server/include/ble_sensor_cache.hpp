// Pure, transport-agnostic sample cache for the BLE sensor source.
//
// Notification callbacks write parsed samples here and the 10 Hz WebSocket
// poll loop reads them through latest(). There is no SimpleBLE dependency:
// raw payloads are passed as spans with an explicit timestamp, so the module
// can be unit-tested without hardware.
#pragma once

#include "ble_parsers.hpp"
#include "device_switcher.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <mutex>
#include <optional>
#include <span>

namespace caferide::ble {

class SensorCache {
public:
    using Clock = std::chrono::steady_clock;

    // ---- Notification handlers (callback threads) -------------------------
    void on_bike(std::span<const uint8_t> bytes, Clock::time_point now);
    void on_cps(std::span<const uint8_t> bytes, Clock::time_point now);
    void on_hr(std::span<const uint8_t> bytes, Clock::time_point now);
    void on_csc(std::span<const uint8_t> bytes, Clock::time_point now);

    // ---- Poll-loop read ----------------------------------------------------
    // Checks the facade-owned connection flags before locking and uses
    // cadence-sensor precedence for METRIC_CADENCE.
    bool latest(uint8_t metric, const std::atomic<bool>& trainer_connected,
                const std::atomic<bool>& cadence_sensor_connected, float& value_out,
                uint32_t& timestamp_ms_out);

    // ---- Slot bookkeeping (worker / source facade) -------------------------
    void clear_for(DeviceKind kind);

private:
    struct Sample {
        float value = 0.f;
        uint32_t ts = 0;
    };

    struct MetricCaches {
        std::optional<Sample> trainer_power;
        std::optional<Sample> trainer_cadence;
        std::optional<Sample> trainer_speed;
        std::optional<Sample> trainer_distance;
        std::optional<Sample> heart_rate;
        std::optional<Sample> external_cadence;
    };

    static void store_sample(std::optional<Sample>& dst, float value, uint32_t ts) {
        dst = Sample{value, ts};
    }

    std::mutex cache_m_;
    MetricCaches cache_;
    double distance_m_ = 0.0;
    std::optional<Clock::time_point> last_speed_tp_;
    CrankCadence crank_;
    CrankCadence cadence_crank_;
};

} // namespace caferide::ble
