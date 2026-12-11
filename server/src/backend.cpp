#include "backend.hpp"

namespace caferide {

Backend create_backend(const BackendOptions& options) {
    auto finish = [](std::string name, std::unique_ptr<SensorSource> src, bool fell_back) {
        Backend backend;
        backend.source_ = std::move(src);
        backend.name_ = std::move(name);
        backend.fell_back_ = fell_back;
        backend.control_ = dynamic_cast<TrainerControl*>(backend.source_.get());
        backend.switcher_ = dynamic_cast<DeviceSwitcher*>(backend.source_.get());
        return backend;
    };

    // Explicit backend: fall back to mock when it is unknown or unavailable.
    if (!options.name.empty()) {
        if (options.name == "ble") {
            if (auto src = make_ble_source(options.ble)) {
                return finish("ble", std::move(src), false);
            }
            return finish("mock", std::make_unique<MockSensorSource>(), true);
        }
        if (options.name == "mock") {
            return finish("mock", std::make_unique<MockSensorSource>(), false);
        }
        return finish("mock", std::make_unique<MockSensorSource>(), true);
    }

    // Auto: prefer the real BLE source, then mock.
    if (auto src = make_ble_source(options.ble)) {
        return finish("ble", std::move(src), false);
    }
    return finish("mock", std::make_unique<MockSensorSource>(), true);
}

} // namespace caferide
