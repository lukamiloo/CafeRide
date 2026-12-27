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
    // CPS cadence-only fallback when the trainer's FTMS Indoor Bike Data is
    // already supplying power.
    void on_trainer_cps_cadence(std::span<const uint8_t> bytes, Clock::time_point now);
    void on_hr(std::span<const uint8_t> bytes, Clock::time_point now);
    // Cycling Speed and Cadence from the trainer's own built-in CSC service.
    void on_trainer_csc(std::span<const uint8_t> bytes, Clock::time_point now);
    // Cycling Speed and Cadence from a dedicated cadence sensor.
    void on_csc(std::span<const uint8_t> bytes, Clock::time_point now);

    // ---- Poll-loop read ----------------------------------------------------
    // Checks the facade-owned connection flags before locking and uses
    // cadence-sensor precedence for METRIC_CADENCE: a connected dedicated
    // sensor exclusively owns cadence, otherwise the trainer's built-in
    // cadence (FTMS, CPS or CSC) is the automatic fallback.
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
        // FTMS Indoor Bike Data cadence, CPS crank cadence, and trainer CSC
        // cadence stay separate so trainer-internal fallbacks never race.
        std::optional<Sample> trainer_ftms_cadence;
        std::optional<Sample> trainer_aux_cadence;
        std::optional<Sample> trainer_speed;
        std::optional<Sample> trainer_distance;
        std::optional<Sample> heart_rate;
        std::optional<Sample> external_cadence;
    };

    static void store_sample(std::optional<Sample>& dst, float value, uint32_t ts) {
        dst = Sample{value, ts};
    }

    void handle_trainer_cps(std::span<const uint8_t> bytes, Clock::time_point now,
                            bool store_power);

    std::mutex cache_m_;
    MetricCaches cache_;
    double distance_m_ = 0.0;
    std::optional<Clock::time_point> last_speed_tp_;
    // Once FTMS has reported a real (non-zero) cadence it is the trainer's
    // primary cadence source; until then CPS/CSC crank cadence is used.
    bool trainer_ftms_cadence_seen_ = false;
    CrankCadence crank_;
    CrankCadence trainer_csc_crank_;
    CrankCadence cadence_crank_;
};

} // namespace caferide::ble
