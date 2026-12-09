#include "sensor_factory.hpp"

namespace caferide {

SensorRuntime create_sensor_runtime(const SensorOptions& options) {
    auto finish = [](std::string backend, std::unique_ptr<SensorSource> src,
                     bool fell_back) {
        SensorRuntime runtime;
        runtime.source = std::move(src);
        runtime.backend = std::move(backend);
        runtime.fell_back = fell_back;
        runtime.control = dynamic_cast<TrainerControl*>(runtime.source.get());
        runtime.switcher = dynamic_cast<DeviceSwitcher*>(runtime.source.get());
        return runtime;
    };

    // Explicit backend: fall back to mock when it is unknown or unavailable.
    if (!options.backend.empty()) {
        if (options.backend == "ble") {
            if (auto src = make_ble_source(options.ble)) {
                return finish("ble", std::move(src), false);
            }
            return finish("mock", std::make_unique<MockSensorSource>(), true);
        }
        if (options.backend == "mock") {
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
