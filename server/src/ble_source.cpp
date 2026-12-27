// Real BLE source built on SimpleBLE.
//
// BleSensorSource is the facade implementing SensorSource, TrainerControl and
// DeviceSwitcher. It owns the shared pure state (SensorCache, DeviceRegistry,
// ControlPoint, selection state) and the BleWorker thread, and delegates:
//
//   - latest()/sample handling -> ble::SensorCache (callback threads write it,
//     the 10 Hz WebSocket poll loop reads it and never touches SimpleBLE);
//   - device list / active links -> ble::DeviceRegistry;
//   - FTMS target state -> ble::ControlPoint;
//   - all SimpleBLE calls -> BleWorker's non-blocking per-slot state machine.
//
// Parsing, FTMS command encoding and the control-point protocol live in
// ble_parsers / ftms_codec / ble_control so they can be unit-tested without
// hardware.
#include "ble_source.hpp"

#ifdef HAVE_SIMPLEBLE

#include "ble_control.hpp"
#include "ble_device_registry.hpp"
#include "ble_sensor_cache.hpp"
#include "ble_worker.hpp"
#include "device_switcher.hpp"
#include "prefs.hpp"
#include "trainer_control.hpp"

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#endif // HAVE_SIMPLEBLE

namespace caferide {

#ifdef HAVE_SIMPLEBLE
namespace {

constexpr int kTrainer = 0;
constexpr int kHeartRate = 1;
constexpr int kCadence = 2;

int slot_index(DeviceKind kind) {
    return static_cast<int>(kind);
}

class BleSensorSource final : public SensorSource, public TrainerControl,
                              public DeviceSwitcher {
public:
    explicit BleSensorSource(BleConfig cfg)
        : cfg_(std::move(cfg)),
          worker_(cfg_, selection_, cache_, registry_, ctrl_, trainer_connected_,
                  cadence_sensor_connected_) {
        // Seed the selector overrides from the last saved selection so the app
        // reconnects the same sensors on launch. An explicit CLI filter still
        // acts as a fallback when nothing is saved.
        const auto saved = load_selection();
        if (!saved.trainer_id.empty()) selection_.overrides[kTrainer] = saved.trainer_id;
        if (!saved.hr_id.empty()) selection_.overrides[kHeartRate] = saved.hr_id;
        if (!saved.cadence_id.empty()) selection_.overrides[kCadence] = saved.cadence_id;
    }
    ~BleSensorSource() override { stop(); }

    // ---- SensorSource -----------------------------------------------------
    const std::vector<SensorInfo>& sensors() const override {
        return default_sensors();
    }

    bool latest(uint16_t /*sensor_id*/, uint8_t metric, float& value_out,
                uint32_t& timestamp_ms_out) override {
        return cache_.latest(metric, trainer_connected_, cadence_sensor_connected_,
                             value_out, timestamp_ms_out);
    }

    bool start() override { return worker_.start(); }

    void stop() override { worker_.stop(); }

    bool is_connected() const override {
        // The dedicated cadence slot is an independent companion source: a
        // cadence sample must still publish when the trainer link is absent.
        return trainer_connected_.load() || cadence_sensor_connected_.load();
    }

    // ---- TrainerControl ---------------------------------------------------
    bool has_control() const override { return ctrl_.has_control(); }
    bool control_available() const override { return ctrl_.available(); }
    bool erg_active() const override { return ctrl_.erg_active(); }
    int target_power() const override { return ctrl_.target_w(); }

    bool set_target_power(int watts) override {
        if (!trainer_connected_.load()) return false;
        ctrl_.post_target(watts);
        return true;
    }

    bool sim_active() const override { return ctrl_.sim_active(); }
    int sim_grade_centi_pct() const override { return ctrl_.sim_grade_centi_pct(); }

    bool set_simulation(int grade_centi_pct) override {
        if (!trainer_connected_.load()) return false;
        ctrl_.post_simulation(grade_centi_pct);
        return true;
    }

    void release_control() override {
        ctrl_.release();
    }

    // ---- DeviceSwitcher ---------------------------------------------------
    std::vector<DeviceInfo> devices() const override {
        return registry_.devices();
    }

    void request_scan() override {
        std::lock_guard<std::mutex> lock(selection_.m);
        ++selection_.scan_gen;
    }

    bool select(const std::string& id, DeviceKind kind) override {
        const int idx = slot_index(kind);
        // The selector must name a device we've actually seen. One registry
        // lookup keeps the found/active check atomic under a single lock.
        const auto lookup = registry_.lookup(id, kind);
        if (!lookup.found) return false;

        StoredSelection saved;
        {
            std::lock_guard<std::mutex> lock(selection_.m);
            // Selecting the already-connected device is a no-op unless a
            // different selection is still pending; in that case restore the
            // override to the active device to cancel the pending switch.
            if (lookup.active && selection_.overrides[idx] == id) return true;
            selection_.overrides[idx] = id;
            // Per-slot generation: a selection only affects that kind's slot,
            // even if a scan/connect is currently in flight.
            ++selection_.select_gens[idx];
            saved = {selection_.overrides[kTrainer], selection_.overrides[kHeartRate],
                     selection_.overrides[kCadence]};
        }
        // Persist outside the lock so the next launch auto-reconnects this set.
        save_selection(saved);
        return true;
    }

private:
    BleConfig cfg_;
    BleSelectionState selection_;
    std::atomic<bool> trainer_connected_{false};
    std::atomic<bool> cadence_sensor_connected_{false};
    ble::SensorCache cache_;
    ble::DeviceRegistry registry_;
    ble::ControlPoint ctrl_;
    BleWorker worker_;
};

} // namespace
#endif // HAVE_SIMPLEBLE

bool ble_available() {
#ifdef HAVE_SIMPLEBLE
    return true;
#else
    return false;
#endif
}

std::unique_ptr<SensorSource> make_ble_source(const BleConfig& config) {
#ifdef HAVE_SIMPLEBLE
    return std::make_unique<BleSensorSource>(config);
#else
    (void)config;
    return nullptr;
#endif
}

} // namespace caferide
