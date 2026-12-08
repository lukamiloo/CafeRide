// Sensor source abstraction.
//
// The poller talks to this interface, so the platform-specific BLE transport
// (CoreBluetooth / BlueZ / WinRT) can be swapped in later without touching the
// protocol or the WebSocket server. For now we ship a mock source.
#pragma once

#include "protocol.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace caferide {

// A named sensor the backend knows about (id + human-readable name).
struct SensorInfo {
    uint16_t    id;
    std::string name;
};

// Interface a transport must implement.
class SensorSource {
public:
    virtual ~SensorSource() = default;

    // Return the sensors this source exposes.
    virtual std::vector<SensorInfo> sensors() const = 0;

    // Return the latest sample for the given metric (or empty if unavailable).
    virtual bool latest(uint16_t sensor_id, uint8_t metric, float& value_out,
                        uint32_t& timestamp_ms_out) = 0;

    // Called once at startup / reconnect.
    virtual bool start() = 0;
    virtual void stop() = 0;
    virtual bool is_connected() const = 0;
};

// Mock source that emits plausible, slowly-varying values so the whole
// poll -> encode -> WS -> decode -> graph pipeline can be built and tested
// before any hardware is involved.
class MockSensorSource : public SensorSource {
public:
    MockSensorSource();

    std::vector<SensorInfo> sensors() const override;
    bool latest(uint16_t sensor_id, uint8_t metric, float& value_out,
                uint32_t& timestamp_ms_out) override;

    bool start() override;
    void stop() override;
    bool is_connected() const override;

private:
    bool connected_ = false;
    // Per-metric simulated state.
    float power_ = 0.f;
    float heart_rate_ = 0.f;
    float cadence_ = 0.f;
    float speed_ = 0.f;
    float distance_ = 0.f;
    float energy_ = 0.f;
};

} // namespace caferide