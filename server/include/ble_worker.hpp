// SimpleBLE worker thread and per-slot connection state machine.
//
// Owns all SimpleBLE calls: adapter loop, scan/connect/disconnect/health,
// selection changes and FTMS ERG writes. Pure sample/device/control state is
// injected by BleSensorSource and outlives the worker thread (stop() joins it
// before shared state is destroyed).
#pragma once

#ifdef HAVE_SIMPLEBLE

#include "ble_control.hpp"
#include "ble_device_registry.hpp"
#include "ble_sensor_cache.hpp"
#include "ble_source.hpp"

#include <simpleble/SimpleBLE.h>

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

namespace caferide {

// Selection/prefs state shared between the source facade and its worker.
// Guarded by m_.
struct BleSelectionState {
    std::mutex m;
    std::string overrides[3]; // trainer, HR, cadence (empty = auto-select)
    uint32_t select_gens[3] = {0, 0, 0};
    uint32_t scan_gen = 0;
};

class BleWorker {
public:
    BleWorker(const BleConfig& cfg, BleSelectionState& selection,
              ble::SensorCache& cache, ble::DeviceRegistry& registry,
              ble::ControlPoint& ctrl, std::atomic<bool>& trainer_connected,
              std::atomic<bool>& cadence_sensor_connected);
    ~BleWorker();

    bool start();
    void stop();

private:
    using Clock = std::chrono::steady_clock;

    struct LinkState {
        SimpleBLE::Peripheral peripheral;
        bool active = false;
        bool auto_retry = false; // keep scanning for this slot when disconnected
        int miss = 0;
        Clock::time_point next_attempt{};
    };

    struct ParsedAdvert {
        DeviceKind kind = DeviceKind::Trainer;
        bool has_ftms = false;
        bool known = false;
    };

    // ---- FTMS control point (worker thread) --------------------------------
    bool write_control(SimpleBLE::Peripheral& trainer, const std::string& svc,
                       const std::string& chr, const SimpleBLE::ByteArray& data);
    bool request_control(SimpleBLE::Peripheral& trainer, const std::string& svc,
                         const std::string& chr);
    bool send_target_power(SimpleBLE::Peripheral& trainer, const std::string& svc,
                           const std::string& chr, int watts);
    bool send_simulation_params(SimpleBLE::Peripheral& trainer, const std::string& svc,
                                const std::string& chr, int grade_centi_pct);
    static int8_t clamp_rssi(SimpleBLE::Peripheral& p);
    static ParsedAdvert classify(SimpleBLE::Peripheral& p);

    // ---- Slot connection / teardown (worker thread only) -------------------
    void disconnect_trainer_link();
    void disconnect_hr_link();
    void disconnect_cadence_link();
    void disconnect_slot(DeviceKind kind);
    bool connect_trainer(SimpleBLE::Peripheral& candidate);
    bool connect_hr(SimpleBLE::Peripheral& candidate);
    bool connect_cadence(SimpleBLE::Peripheral& candidate);
    bool connect_slot(DeviceKind kind, SimpleBLE::Peripheral candidate);

    // ---- Scanning (worker thread only, non-blocking) -----------------------
    bool start_scan(SimpleBLE::Adapter& adapter, Clock::time_point now);
    std::array<std::optional<SimpleBLE::Peripheral>, 3> process_scan_results(
        std::vector<SimpleBLE::Peripheral>& results);
    void finish_scan(SimpleBLE::Adapter& adapter, Clock::time_point now);

    // ---- Worker state machine ---------------------------------------------
    void handle_link_health(Clock::time_point now);
    void handle_selection_changes(Clock::time_point now, const uint32_t gens[3],
                                  const std::string overrides[3]);
    void apply_trainer_targets();
    void begin_session();
    void cleanup_session(SimpleBLE::Adapter* adapter);
    void step_session(SimpleBLE::Adapter& adapter);
    void sleep_retry();
    void worker();

    const BleConfig& cfg_;
    BleSelectionState& selection_;
    ble::SensorCache& cache_;
    ble::DeviceRegistry& registry_;
    ble::ControlPoint& ctrl_;
    std::atomic<bool>& trainer_connected_;
    std::atomic<bool>& cadence_sensor_connected_;

    std::thread thread_;
    std::atomic<bool> run_{false};

    // Worker-thread-only state.
    std::array<LinkState, 3> links_;
    std::string trainer_ftms_svc_, trainer_bike_chr_, trainer_cps_svc_,
        trainer_cps_chr_, trainer_csc_svc_, trainer_csc_chr_, trainer_ctl_chr_;
    std::string hr_svc_, hr_chr_;
    std::string csc_svc_, csc_chr_;
    bool ctl_write_request_ = false;
    bool sim_unsupported_ = false; // FTMS 0x11 rejected with 0x02/0x03
    bool scanning_ = false;
    Clock::time_point scan_deadline_{};
    uint32_t scan_seen_ = 0;
    uint32_t applied_gens_[3] = {0, 0, 0};
};

} // namespace caferide

#endif // HAVE_SIMPLEBLE
