// Device discovery and switching capability.
//
// A source that can be pointed at different physical devices (the BLE source)
// implements this; read-only or single-device sources (mock) do not. It mirrors
// TrainerControl: a thin capability interface that main resolves through the
// factory and drives from inbound WebSocket messages.
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "protocol_generated.hpp"

namespace caferide {

enum class DeviceKind : uint8_t {
    Trainer = DEVICE_KIND_TRAINER,     // smart trainer (FTMS) or standalone power meter (CPS)
    HeartRate = DEVICE_KIND_HR,        // heart-rate strap (0x180D)
    Cadence = DEVICE_KIND_CADENCE,     // standalone cadence sensor (CSC 0x1816)
};

struct DeviceInfo {
    DeviceKind kind = DeviceKind::Trainer;
    int8_t rssi = 0;          // dBm; 0 when unknown
    bool connected = false;
    std::string id;           // SimpleBLE identifier — the selector
    std::string name;         // human-readable advertisement name
};

class DeviceSwitcher {
public:
    virtual ~DeviceSwitcher() = default;

    // Snapshot of the most recent scan. Empty until the first scan completes.
    virtual std::vector<DeviceInfo> devices() const = 0;

    // Kick off a one-shot scan; results become visible via devices().
    virtual void request_scan() = 0;

    // Disconnect the current device (if any) and connect to the given one.
    // Returns false when the id is unknown or the source can't switch.
    virtual bool select(const std::string& id, DeviceKind kind) = 0;
};

} // namespace caferide
