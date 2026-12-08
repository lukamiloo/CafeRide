#include "sensors.hpp"

#include <algorithm>
#include <chrono>
#include <random>

namespace caferide {

namespace {
using Clock = std::chrono::steady_clock;

// Milliseconds since epoch (low 32 bits are all the protocol carries).
uint32_t now_ms() {
    using namespace std::chrono;
    return uint32_t(duration_cast<milliseconds>(Clock::now().time_since_epoch()).count());
}

// Uniform noise in [-amp, +amp].
float jitter(std::mt19937& rng, float amp) {
    std::uniform_real_distribution<float> d(-amp, amp);
    return d(rng);
}
} // namespace

MockSensorSource::MockSensorSource() : last_update_(Clock::now()) {}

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
    last_update_ = Clock::now();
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

    // Advance the simulation by the real elapsed time. `latest` is called once
    // per sensor per tick, so the first call after a tick advances the state
    // and the remaining calls see a ~0 dt.
    auto now = Clock::now();
    float dt = std::chrono::duration<float>(now - last_update_).count();
    last_update_ = now;
    if (dt > 0.5f) dt = 0.5f; // don't leap forward after a stall

    if (dt > 0.f) {
        // Mean-reverting random walk around a plausible cruising effort.
        power_      = std::clamp(power_ + ((180.f - power_) * 2.f + jitter(rng_, 80.f)) * dt, 0.f, 600.f);
        heart_rate_ = std::clamp(heart_rate_ + ((130.f - heart_rate_) * 2.f + jitter(rng_, 20.f)) * dt, 40.f, 200.f);
        cadence_    = std::clamp(cadence_ + ((85.f - cadence_) * 2.f + jitter(rng_, 30.f)) * dt, 0.f, 140.f);
        speed_      = std::clamp(speed_ + ((8.f - speed_) * 2.f + jitter(rng_, 8.f)) * dt, 0.f, 20.f);

        distance_ += speed_ * dt;            // m/s * s = m
        energy_   += (power_ / 1000.f) * dt; // kW * s = kJ
    }

    switch (metric) {
        case METRIC_POWER:      value_out = power_; break;
        case METRIC_HEART_RATE: value_out = heart_rate_; break;
        case METRIC_CADENCE:    value_out = cadence_; break;
        case METRIC_SPEED:      value_out = speed_; break;
        case METRIC_DISTANCE:   value_out = distance_; break;
        case METRIC_ENERGY:     value_out = energy_; break;
        default:                value_out = 0.f; break;
    }

    timestamp_ms_out = now_ms();
    (void)sensor_id; // mock ignores the id; all metrics come from one source
    return true;
}

} // namespace caferide
