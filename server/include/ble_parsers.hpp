// Pure BLE data parsers.
//
// These decode the raw notification payloads (FTMS Indoor Bike Data, Cycling
// Power Measurement, Heart Rate Measurement) into plain structs. They have no
// SimpleBLE or threading dependency, so they can be unit-tested from captured
// bytes — the job Phase 2c was reserved for.
#pragma once

#include <cstdint>
#include <optional>
#include <span>

namespace caferide::ble {

// FTMS Indoor Bike Data (0x2AD2).
struct IndoorBikeData {
    std::optional<float> speed_mps;    // present when the speed flag is set
    std::optional<float> cadence_rpm;  // present when the cadence flag is set
    std::optional<float> power_w;      // present when the power flag is set
};
std::optional<IndoorBikeData> parse_indoor_bike(std::span<const uint8_t> bytes);

// Cycling Power Measurement (0x2A63).
struct CyclingPowerData {
    float power_w = 0.f;                       // always present
    std::optional<uint16_t> crank_revs;        // set when crank-revolution flag set
    std::optional<uint16_t> crank_time1024;    // set with the above; 1/1024 s
};
std::optional<CyclingPowerData> parse_cycling_power(std::span<const uint8_t> bytes);

// Heart Rate Measurement (0x2A37). Returns bpm, or nullopt when absent/zero.
std::optional<float> parse_heart_rate(std::span<const uint8_t> bytes);

// Cycling Speed and Cadence Measurement (0x2A5B). We only surface the crank
// (cadence) fields; wheel data is ignored.
struct CscData {
    std::optional<uint16_t> crank_revs;     // cumulative crank revolutions
    std::optional<uint16_t> crank_time1024; // last crank event time, 1/1024 s
};
std::optional<CscData> parse_csc(std::span<const uint8_t> bytes);

// Converts successive crank-revolution samples to cadence (rpm). Stateful only
// across samples; otherwise transport-agnostic.
class CrankCadence {
public:
    // Returns rpm, or nullopt when the gap is missing or too large to trust.
    std::optional<float> update(uint16_t revs, uint16_t time1024);
    // Forget the previous event so the first sample after a reconnect only
    // establishes a new baseline instead of comparing across sessions.
    void reset();

private:
    bool have_ = false;
    uint16_t last_revs_ = 0;
    uint16_t last_time_ = 0;
};

} // namespace caferide::ble
