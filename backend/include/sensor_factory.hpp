// Sensor backend resolution.
//
// One free function resolves a backend name (or auto-selects) into a
// SensorRuntime bundle: the source plus its optional TrainerControl and
// DeviceSwitcher capabilities. With only two backends today (ble, mock) this is
// an honest switch, not a plugin registry — promote to a registry only if
// backends become user-extensible.
#pragma once

#include "ble_source.hpp"
#include "device_switcher.hpp"
#include "sensors.hpp"
#include "trainer_control.hpp"

#include <memory>
#include <string>

namespace caferide {

struct SensorOptions {
    // Empty = auto (try "ble", then fall back to "mock").
    std::string backend;
    BleConfig ble;
};

struct SensorRuntime {
    std::unique_ptr<SensorSource> source;
    TrainerControl* control = nullptr;  // non-owning; null for read-only sources
    DeviceSwitcher* switcher = nullptr; // non-owning; null when not switchable
    std::string backend;                // resolved backend name
    bool fell_back = false;             // requested backend unavailable -> mock
};

// Resolve a backend and pair it with its optional capabilities.
SensorRuntime create_sensor_runtime(const SensorOptions& options);

} // namespace caferide
