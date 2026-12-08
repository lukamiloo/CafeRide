#include "sensors.hpp"

#include <chrono>
#include <cmath>
#include <random>

namespace caferide {

namespace {
// Milliseconds since epoch (low 32 bits are all the protocol carries).
uint32_t now_ms() {
    using namespace std::chrono;
    return uint32_t(duration_cast<milliseconds>(
                         steady_clock::now().time_since_epoch())
                         .count());
}

// Deterministic-ish smooth wander so the graphs look alive.
float drift(float base, float amp) {
    static std::mt19937 rng(12345);
    std::uniform_real_distribution<float> d(-amp, amp);
    return base + d(rng);
}
} // namespace

MockSensorSource::MockSensorSource() = default;

std::vector<SensorInfo> MockSensorSource::sensors() const {
    return {
        {0x0001, "Power"},
        {0x0002, "Heart Rate"},
        {0x0003, "Cadence"},
        {0x0004, "Speed"},
        {0x0005, "Distance"},
    };
}

bool MockSensorSource::start() {
    connected_ = true;
    return true;
}

void MockSensorSource::stop() {
    connected_ = false;
}

bool MockSensorSource::is_connected() const {
    return connected_;
}

bool MockSensorSource::latest(uint16_t sensor_id, uint8_t metric, float& value_out,
                              uint32_t& timestamp_ms_out) {
    if (!connected_) return false;

    // Update the underlying simulated state a little each call.
    power_      = std::max(0.f, drift(power_ ? power_ : 180.f, 25.f));
    heart_rate_ = std::max(40.f, drift(heart_rate_ ? heart_rate_ : 130.f, 8.f));
    cadence_   = std::max(0.f, drift(cadence_ ? cadence_ : 85.f, 10.f));
    speed_    = std::max(0.f, drift(speed_ ? speed_ : 28.f, 6.f));
    // Distance / energy accumulate.
    distance_ += (speed_ / 3600.f) * 0.25f; // m over the tick
    energy_   += (power_ / 1000.f) * 0.25f; // kJ over the tick

    switch (metric) {
        case METRIC_POWER:     value_out = power_; break;
        case METRIC_HEART_RATE: value_out = heart_rate_; break;
        case METRIC_CADENCE:   value_out = cadence_; break;
        case METRIC_SPEED:     value_out = speed_; break;
        case METRIC_DISTANCE:  value_out = distance_; break;
        case METRIC_ENERGY:    value_out = energy_; break;
        default:               value_out = 0.f; break;
    }

    timestamp_ms_out = now_ms();
    (void)sensor_id; // mock ignores the id; all metrics come from one source
    return true;
}

} // namespace caferide