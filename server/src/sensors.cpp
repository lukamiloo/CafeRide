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

const std::vector<SensorInfo>& default_sensors() {
    static const std::vector<SensorInfo> kSensors = {
        {0x0001, "Power", METRIC_POWER},
        {0x0002, "Heart Rate", METRIC_HEART_RATE},
        {0x0003, "Cadence", METRIC_CADENCE},
        {0x0004, "Speed", METRIC_SPEED},
        {0x0005, "Distance", METRIC_DISTANCE},
    };
    return kSensors;
}

MockSensorSource::MockSensorSource() : last_update_(Clock::now()) {
    devices_ = {
        {DeviceKind::Trainer, -47, true, "mock-trainer-1", "Hammer 13530 (mock)"},
        {DeviceKind::Trainer, -72, false, "mock-trainer-2", "Kickr Core (mock)"},
        {DeviceKind::HeartRate, -61, true, "mock-hr-1", "Polar H10 (mock)"},
        {DeviceKind::HeartRate, -80, false, "mock-hr-2", "Wahoo TICKR (mock)"},
        {DeviceKind::Cadence, -66, true, "mock-cad-1", "Wahoo Cadence (mock)"},
        {DeviceKind::Cadence, -85, false, "mock-cad-2", "Garmin Cadence (mock)"},
    };
}

const std::vector<SensorInfo>& MockSensorSource::sensors() const {
    return default_sensors();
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

bool MockSensorSource::has_control() const {
    // The mock always grants control; ERG being idle is a separate state.
    return connected_;
}

bool MockSensorSource::control_available() const {
    return true;
}

bool MockSensorSource::erg_active() const {
    return erg_active_;
}

int MockSensorSource::target_power() const {
    return target_power_;
}

bool MockSensorSource::set_target_power(int watts) {
    target_power_ = std::clamp(watts, 0, 2000);
    erg_active_ = target_power_ > 0;
    sim_active_ = false;
    sim_grade_centi_pct_ = 0;
    return true;
}

bool MockSensorSource::sim_active() const {
    return sim_active_;
}

int MockSensorSource::sim_grade_centi_pct() const {
    return sim_grade_centi_pct_;
}

bool MockSensorSource::set_simulation(int grade_centi_pct) {
    sim_grade_centi_pct_ = std::clamp(grade_centi_pct, -2000, 2000);
    sim_active_ = true;
    erg_active_ = false;
    target_power_ = 0;
    return true;
}

void MockSensorSource::release_control() {
    target_power_ = 0;
    erg_active_ = false;
    sim_active_ = false;
    sim_grade_centi_pct_ = 0;
}

std::vector<DeviceInfo> MockSensorSource::devices() const {
    return devices_;
}

void MockSensorSource::request_scan() {
    // The mock list is static; a scan is a no-op that leaves it unchanged.
}

bool MockSensorSource::select(const std::string& id, DeviceKind kind) {
    for (auto& d : devices_) {
        if (d.id != id || d.kind != kind) continue;
        // Mark the chosen device connected and the sibling of the same kind
        // disconnected, mirroring how a real switch replaces one peripheral.
        for (auto& other : devices_) {
            if (other.kind == kind) other.connected = (&other == &d);
        }
        return true;
    }
    return false;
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
        // Mean-reverting random walk around a plausible cruising effort. In
        // ERG mode power tracks the requested target instead of a fixed 180 W.
        const float power_target = erg_active_ ? float(target_power_) : 180.f;
        const float power_noise = erg_active_ ? 10.f : 80.f;
        power_      = std::clamp(power_ + ((power_target - power_) * 2.f + jitter(rng_, power_noise)) * dt, 0.f, 600.f);
        heart_rate_ = std::clamp(heart_rate_ + ((130.f - heart_rate_) * 2.f + jitter(rng_, 20.f)) * dt, 40.f, 200.f);
        cadence_    = std::clamp(cadence_ + ((85.f - cadence_) * 2.f + jitter(rng_, 30.f)) * dt, 0.f, 140.f);
        speed_      = std::clamp(speed_ + ((8.f - speed_) * 2.f + jitter(rng_, 8.f)) * dt, 0.f, 20.f);

        distance_ += double(speed_) * double(dt);  // m/s * s = m
        energy_   += (double(power_) / 1000.0) * double(dt); // kW * s = kJ
    }

    switch (metric) {
        case METRIC_POWER:      value_out = power_; break;
        case METRIC_HEART_RATE: value_out = heart_rate_; break;
        case METRIC_CADENCE:    value_out = cadence_; break;
        case METRIC_SPEED:      value_out = speed_; break;
        case METRIC_DISTANCE:   value_out = float(distance_); break;
        case METRIC_ENERGY:     value_out = float(energy_); break;
        default:                value_out = 0.f; break;
    }

    timestamp_ms_out = now_ms();
    (void)sensor_id; // mock ignores the id; all metrics come from one source
    return true;
}

} // namespace caferide
