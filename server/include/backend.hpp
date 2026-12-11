// Sensor backend resolution and ownership.
//
// A Backend owns a resolved SensorSource together with its optional capability
// interfaces (TrainerControl, DeviceSwitcher). Capabilities are resolved once,
// at construction, via dynamic_cast — the source *is-a* source and may also
// *be-a* controller / switcher, so interface segregation plus one cast is the
// honest model. No raw non-owning pointers escape this type.
#pragma once

#include "ble_source.hpp"
#include "device_switcher.hpp"
#include "sensors.hpp"
#include "trainer_control.hpp"

#include <memory>
#include <string>

namespace caferide {

struct BackendOptions {
    // Empty = auto (try "ble", then fall back to "mock").
    std::string name;
    BleConfig ble;
};

// Owns a resolved backend and exposes its capabilities by type.
class Backend {
public:
    Backend() = default;
    Backend(Backend&&) = default;
    Backend& operator=(Backend&&) = default;
    Backend(const Backend&) = delete;
    Backend& operator=(const Backend&) = delete;

    const std::string& name() const { return name_; }
    bool fell_back() const { return fell_back_; }

    SensorSource& source() { return *source_; }
    TrainerControl* control() { return control_; }
    DeviceSwitcher* switcher() { return switcher_; }

    explicit operator bool() const { return source_ != nullptr; }

private:
    friend Backend create_backend(const BackendOptions& options);

    std::unique_ptr<SensorSource> source_;
    TrainerControl* control_ = nullptr;
    DeviceSwitcher* switcher_ = nullptr;
    std::string name_;
    bool fell_back_ = false;
};

// Resolve a backend, falling back to mock when the requested one is unknown or
// unavailable. An empty Backend is returned only if even the mock fails, which
// cannot happen in practice.
Backend create_backend(const BackendOptions& options);

} // namespace caferide
