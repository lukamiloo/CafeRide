// Sensor source abstraction.
//
// The poller talks to this interface, so the platform-specific BLE transport
// (CoreBluetooth / BlueZ / WinRT) can be swapped in later without touching the
// protocol or the WebSocket server. For now we ship a mock source.
#pragma once

#include "device_switcher.hpp"
#include "protocol.hpp"
#include "trainer_control.hpp"

#include <chrono>
#include <cstdint>
#include <random>
#include <vector>

namespace caferide {

// Interface a transport must implement.
class SensorSource {
public:
    virtual ~SensorSource() = default;

    // Return the sensors this source exposes. The list is fixed for now, so
    // sources return a shared reference instead of copying it per client.
    virtual const std::vector<SensorInfo>& sensors() const = 0;

    // Return the latest sample for the given metric (or empty if unavailable).
    virtual bool latest(uint16_t sensor_id, uint8_t metric, float& value_out,
                        uint32_t& timestamp_ms_out) = 0;

    // Called once at startup / reconnect.
    virtual bool start() = 0;
    virtual void stop() = 0;
    virtual bool is_connected() const = 0;
};

// The fixed five-channel list shared by every source. Centralising it avoids
// drift between the mock and BLE implementations.
const std::vector<SensorInfo>& default_sensors();

// Mock source that emits plausible, slowly-varying values so the whole
// poll -> encode -> WS -> decode -> graph pipeline can be built and tested
// before any hardware is involved. It also pretends to be an ERG trainer and a
// switchable two-device (trainer + HR) setup, so the control and switching
// paths can be exercised without a bike attached.
class MockSensorSource : public SensorSource, public TrainerControl,
                         public DeviceSwitcher {
public:
    MockSensorSource();

    const std::vector<SensorInfo>& sensors() const override;
    bool latest(uint16_t sensor_id, uint8_t metric, float& value_out,
                uint32_t& timestamp_ms_out) override;

    bool start() override;
    void stop() override;
    bool is_connected() const override;

    bool has_control() const override;
    bool control_available() const override;
    bool erg_active() const override;
    int target_power() const override;
    bool set_target_power(int watts) override;
    bool sim_active() const override;
    int sim_grade_centi_pct() const override;
    bool set_simulation(int grade_centi_pct) override;
    void release_control() override;

    std::vector<DeviceInfo> devices() const override;
    void request_scan() override;
    bool select(const std::string& id, DeviceKind kind) override;

private:
    bool connected_ = false;
    // Per-metric simulated state, initialised to a plausible cruising effort.
    float power_ = 180.f;      // W
    float heart_rate_ = 130.f; // bpm
    float cadence_ = 85.f;     // rpm
    float speed_ = 8.f;        // m/s (~29 km/h)
    double distance_ = 0.0;    // m
    double energy_ = 0.0;      // kJ
    int target_power_ = 0;     // W; 0 means ERG off
    bool erg_active_ = false;
    bool sim_active_ = false;
    int sim_grade_centi_pct_ = 0; // 0.01 % units, ±2000
    std::vector<DeviceInfo> devices_; // fake trainer + HR for switching tests
    std::chrono::steady_clock::time_point last_update_;
    std::mt19937 rng_{12345};
};

} // namespace caferide
