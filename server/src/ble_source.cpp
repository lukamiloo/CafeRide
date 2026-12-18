// Real BLE source built on SimpleBLE.
//
// Architecture: every physical sensor is an independent "slot" (trainer, HR,
// cadence) with its own connection, health debounce, reconnect schedule and
// parser/cache. A single worker thread owns all SimpleBLE calls and runs a
// non-blocking state machine:
//
//   - scanning is a deadline-based start/stop job, never blocking link health
//     checks, ERG target writes, or any active connection;
//   - a scan only updates discovery/candidates and may connect *disconnected*
//     slots — it never disconnects or reconnects an active link;
//   - selecting a device bumps only that slot's generation, disconnects only
//     that slot, and lets the scan loop resolve the new device;
//   - trainer ERG/workout state depends solely on the trainer slot, while HR
//     and cadence live independently of it.
//
// Notification callbacks only update mutex-guarded caches; the 10 Hz WebSocket
// poll loop reads them through latest() and never touches SimpleBLE.
//
// Parsing and the FTMS control-point protocol live in ble_parsers / ble_control
// so they can be unit-tested without hardware.
#include "ble_source.hpp"
#include "ble_control.hpp"
#include "ble_parsers.hpp"
#include "device_switcher.hpp"
#include "prefs.hpp"
#include "trainer_control.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#ifdef HAVE_SIMPLEBLE
#include <simpleble/SimpleBLE.h>
#endif

namespace caferide {
namespace {

using Clock = std::chrono::steady_clock;

constexpr int kTrainer = 0;
constexpr int kHeartRate = 1;
constexpr int kCadence = 2;

int slot_index(DeviceKind kind) {
    return static_cast<int>(kind);
}

uint32_t to_ms(Clock::time_point tp) {
    return uint32_t(
        std::chrono::duration_cast<std::chrono::milliseconds>(tp.time_since_epoch()).count());
}

uint32_t now_ms() {
    return to_ms(Clock::now());
}

#ifdef HAVE_SIMPLEBLE

using SimpleBLE::ByteArray;
using SimpleBLE::Peripheral;

std::string lower(std::string s) {
    for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return s;
}

// Compare short ("1826") and long ("00001826-0000-1000-8000-00805f9b34fb") UUIDs.
bool uuid_eq(const std::string& a, const std::string& b) {
    auto norm = [](std::string s) {
        s = lower(std::move(s));
        if (s.rfind("0x", 0) == 0) s.erase(0, 2);
        s.erase(std::remove(s.begin(), s.end(), '-'), s.end());
        return s;
    };
    const std::string na = norm(a);
    const std::string nb = norm(b);
    if (na == nb) return true;
    if (na.size() == 4 && nb.size() == 32) return nb.compare(4, 4, na) == 0;
    if (nb.size() == 4 && na.size() == 32) return na.compare(4, 4, nb) == 0;
    return false;
}

bool matches(Peripheral& p, const std::string& filter) {
    if (filter.empty()) return true;
    const std::string needle = lower(filter);
    return lower(p.identifier()).find(needle) != std::string::npos ||
           lower(p.address()).find(needle) != std::string::npos;
}

std::span<const uint8_t> to_span(const ByteArray& b) {
    return std::span<const uint8_t>(b.data(), b.size());
}

// SimpleBLE can throw if the underlying OS object went away; treat that as a
// dropped link rather than letting it escape and tear down the worker.
bool link_up(Peripheral& p) {
    try {
        return p.initialized() && p.is_connected();
    } catch (const std::exception&) {
        return false;
    }
}

struct Sample {
    float value = 0.f;
    uint32_t ts = 0;
};

struct MetricCaches {
    std::optional<Sample> trainer_power;
    std::optional<Sample> trainer_cadence;
    std::optional<Sample> trainer_speed;
    std::optional<Sample> trainer_distance;
    std::optional<Sample> heart_rate;
    std::optional<Sample> external_cadence;
};

class BleSensorSource final : public SensorSource, public TrainerControl,
                              public DeviceSwitcher {
public:
    explicit BleSensorSource(BleConfig cfg) : cfg_(std::move(cfg)) {
        // Seed the selector overrides from the last saved selection so the app
        // reconnects the same sensors on launch. An explicit CLI filter still
        // acts as a fallback when nothing is saved.
        const auto saved = load_selection();
        if (!saved.trainer_id.empty()) overrides_[kTrainer] = saved.trainer_id;
        if (!saved.hr_id.empty()) overrides_[kHeartRate] = saved.hr_id;
        if (!saved.cadence_id.empty()) overrides_[kCadence] = saved.cadence_id;
    }
    ~BleSensorSource() override { stop(); }

    // ---- SensorSource -----------------------------------------------------
    const std::vector<SensorInfo>& sensors() const override {
        return default_sensors();
    }

    bool latest(uint16_t /*sensor_id*/, uint8_t metric, float& value_out,
                uint32_t& timestamp_ms_out) override {
        if (!trainer_connected_.load()) return false;
        std::lock_guard<std::mutex> lock(cache_m_);

        const std::optional<Sample>* sample = nullptr;
        switch (metric) {
            case METRIC_POWER:
                sample = &cache_.trainer_power;
                break;
            case METRIC_HEART_RATE:
                sample = &cache_.heart_rate;
                break;
            case METRIC_SPEED:
                sample = &cache_.trainer_speed;
                break;
            case METRIC_DISTANCE:
                sample = &cache_.trainer_distance;
                break;
            case METRIC_CADENCE:
                // A connected dedicated cadence sensor exclusively owns the
                // cadence metric; the trainer's built-in cadence is the
                // fallback only while no cadence sensor is connected.
                sample = cadence_sensor_connected_.load()
                             ? &cache_.external_cadence
                             : &cache_.trainer_cadence;
                break;
            default:
                return false;
        }
        if (!sample || !*sample) return false;
        value_out = (*sample)->value;
        timestamp_ms_out = (*sample)->ts;
        return true;
    }

    bool start() override {
        if (run_.exchange(true)) return true;
        thread_ = std::thread([this] { worker(); });
        return true;
    }

    void stop() override {
        if (!run_.exchange(false)) return;
        ctrl_.interrupt();
        if (thread_.joinable()) thread_.join();
        trainer_connected_.store(false);
        ctrl_.reset();
    }

    bool is_connected() const override { return trainer_connected_.load(); }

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

    void release_control() override {
        ctrl_.release();
    }

    // ---- DeviceSwitcher ---------------------------------------------------
    std::vector<DeviceInfo> devices() const override {
        std::lock_guard<std::mutex> lock(dev_m_);
        return devices_;
    }

    void request_scan() override {
        std::lock_guard<std::mutex> lock(cfg_m_);
        ++scan_gen_;
    }

    bool select(const std::string& id, DeviceKind kind) override {
        const int idx = slot_index(kind);
        bool found = false;
        bool already_active = false;
        {
            // The selector must name a device we've actually seen.
            std::lock_guard<std::mutex> lock(dev_m_);
            for (const auto& d : devices_) {
                if (d.id == id && d.kind == kind) {
                    found = true;
                    break;
                }
            }
            already_active = !active_ids_[idx].empty() && active_ids_[idx] == id;
        }
        if (!found) return false;

        StoredSelection saved;
        {
            std::lock_guard<std::mutex> lock(cfg_m_);
            // Selecting the already-connected device is a no-op unless a
            // different selection is still pending; in that case restore the
            // override to the active device to cancel the pending switch.
            if (already_active && overrides_[idx] == id) return true;
            overrides_[idx] = id;
            // Per-slot generation: a selection only affects that kind's slot,
            // even if a scan/connect is currently in flight.
            ++select_gens_[idx];
            saved = {overrides_[kTrainer], overrides_[kHeartRate], overrides_[kCadence]};
        }
        // Persist outside the lock so the next launch auto-reconnects this set.
        save_selection(saved);
        return true;
    }

private:
    struct LinkState {
        Peripheral peripheral;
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

    // ---- Sample handling (SimpleBLE callback threads) ---------------------

    void store_sample(std::optional<Sample>& dst, float value, uint32_t ts) {
        dst = Sample{value, ts};
    }

    void on_bike(const ByteArray& b) {
        auto s = ble::parse_indoor_bike(to_span(b));
        if (!s) return;

        const auto now = Clock::now();
        const uint32_t ts = to_ms(now);
        std::lock_guard<std::mutex> lock(cache_m_);
        if (s->power_w) store_sample(cache_.trainer_power, *s->power_w, ts);
        // Always keep the trainer's built-in cadence current: it is used as
        // the fallback whenever no dedicated cadence sensor is connected.
        if (s->cadence_rpm) store_sample(cache_.trainer_cadence, *s->cadence_rpm, ts);
        if (s->speed_mps) {
            // Derive session distance from speed; the trainer's own odometer is
            // not trustworthy (see docs/ARCHITECTURE.md, Phase 2a findings).
            if (last_speed_tp_) {
                const double dt =
                    std::chrono::duration<double>(now - *last_speed_tp_).count();
                if (dt > 0.0 && dt < 2.0) {
                    distance_m_ += double(*s->speed_mps) * dt;
                }
            }
            last_speed_tp_ = now;
            store_sample(cache_.trainer_speed, *s->speed_mps, ts);
            store_sample(cache_.trainer_distance, float(distance_m_), ts);
        }
    }

    void on_cps(const ByteArray& b) {
        auto s = ble::parse_cycling_power(to_span(b));
        if (!s) return;
        const uint32_t ts = now_ms();
        std::optional<float> rpm;
        if (s->crank_revs && s->crank_time1024) {
            rpm = crank_.update(*s->crank_revs, *s->crank_time1024);
        }
        std::lock_guard<std::mutex> lock(cache_m_);
        store_sample(cache_.trainer_power, s->power_w, ts);
        if (rpm) store_sample(cache_.trainer_cadence, *rpm, ts);
    }

    void on_hr(const ByteArray& b) {
        auto bpm = ble::parse_heart_rate(to_span(b));
        if (!bpm) return;
        std::lock_guard<std::mutex> lock(cache_m_);
        store_sample(cache_.heart_rate, *bpm, now_ms());
    }

    // Cycling Speed and Cadence (0x2A5B) from a dedicated cadence sensor.
    void on_csc(const ByteArray& b) {
        auto s = ble::parse_csc(to_span(b));
        if (!s) return;
        if (!s->crank_revs || !s->crank_time1024) return;
        auto rpm = cadence_crank_.update(*s->crank_revs, *s->crank_time1024);
        if (!rpm) return;
        std::lock_guard<std::mutex> lock(cache_m_);
        store_sample(cache_.external_cadence, *rpm, now_ms());
    }

    void on_control(const ByteArray& payload) {
        ctrl_.on_indication(to_span(payload));
    }

    // ---- FTMS control point ------------------------------------------------

    bool write_control(Peripheral& trainer, const std::string& svc,
                       const std::string& chr, const ByteArray& data) {
        try {
            if (ctl_write_request_) trainer.write_request(svc, chr, data);
            else trainer.write_command(svc, chr, data);
            return true;
        } catch (const std::exception& e) {
            std::printf("[ble] control write failed: %s\n", e.what());
            return false;
        }
    }

    bool request_control(Peripheral& trainer, const std::string& svc,
                         const std::string& chr) {
        ctrl_.clear_response();
        std::printf("[ble] requesting FTMS control\n");
        if (!write_control(trainer, svc, chr, ByteArray{0x00})) return false;
        if (ctrl_.await_response(0x00) != ble::ControlPoint::Result::Ok) {
            std::printf("[ble] Request Control failed\n");
            return false;
        }
        ctrl_.mark_control_granted();
        return true;
    }

    bool send_target_power(Peripheral& trainer, const std::string& svc,
                           const std::string& chr, int watts) {
        const int w = std::clamp(watts, 0, 2000);
        const ByteArray data{0x05, static_cast<uint8_t>(w & 0xFF),
                             static_cast<uint8_t>((w >> 8) & 0xFF)};
        ctrl_.clear_response();
        std::printf("[ble] set target power %d W\n", w);
        if (!write_control(trainer, svc, chr, data)) return false;
        return ctrl_.await_response(0x05) == ble::ControlPoint::Result::Ok;
    }

    static int8_t clamp_rssi(Peripheral& p) {
        try {
            const int16_t r = p.rssi();
            return static_cast<int8_t>(std::clamp<int>(r, -128, 127));
        } catch (const std::exception&) {
            return 0;
        }
    }

    // ---- Device cache / active-link bookkeeping ---------------------------

    void set_active(DeviceKind kind, const std::string& id) {
        const int idx = slot_index(kind);
        std::lock_guard<std::mutex> lock(dev_m_);
        const std::string old = active_ids_[idx];
        active_ids_[idx] = id;
        if (!old.empty() && old != id) {
            for (auto& d : devices_) {
                if (d.kind == kind && d.id == old) d.connected = false;
            }
        }
        for (auto& d : devices_) {
            if (d.kind == kind && d.id == id) {
                d.connected = true;
                return;
            }
        }
        DeviceInfo d;
        d.kind = kind;
        d.id = id;
        d.name = id;
        d.rssi = 0;
        d.connected = true;
        devices_.insert(devices_.begin(), std::move(d));
    }

    void clear_active(DeviceKind kind) {
        const int idx = slot_index(kind);
        std::lock_guard<std::mutex> lock(dev_m_);
        const std::string old = std::move(active_ids_[idx]);
        active_ids_[idx].clear();
        if (old.empty()) return;
        for (auto& d : devices_) {
            if (d.kind == kind && d.id == old) d.connected = false;
        }
    }

    void clear_cache_for(DeviceKind kind) {
        std::lock_guard<std::mutex> lock(cache_m_);
        switch (kind) {
            case DeviceKind::Trainer:
                cache_.trainer_power.reset();
                cache_.trainer_cadence.reset();
                cache_.trainer_speed.reset();
                cache_.trainer_distance.reset();
                last_speed_tp_.reset();
                break;
            case DeviceKind::HeartRate:
                cache_.heart_rate.reset();
                break;
            case DeviceKind::Cadence:
                cache_.external_cadence.reset();
                break;
        }
    }

    static ParsedAdvert classify(Peripheral& p) {
        ParsedAdvert info;
        try {
            bool has_ftms = false, has_cps = false, has_csc = false, is_hr = false;
            for (auto& svc : p.services()) {
                const std::string u = svc.uuid();
                if (uuid_eq(u, "1826")) has_ftms = true;
                else if (uuid_eq(u, "1818")) has_cps = true;
                else if (uuid_eq(u, "1816")) has_csc = true;
                else if (uuid_eq(u, "180d")) is_hr = true;
            }
            info.has_ftms = has_ftms;
            // Classify each device into exactly one kind (trainer > cadence >
            // heart rate) so a single device is never used for two roles.
            if (has_ftms || has_cps) info.kind = DeviceKind::Trainer;
            else if (has_csc) info.kind = DeviceKind::Cadence;
            else if (is_hr) info.kind = DeviceKind::HeartRate;
            else return info;
            info.known = true;
        } catch (const std::exception&) {
            // Advertisement not available; skip this result.
            info.known = false;
        }
        return info;
    }

    // ---- Slot connection / teardown (worker thread only) ------------------

    void disconnect_trainer_link() {
        Peripheral& trainer = links_[kTrainer].peripheral;
        if (!trainer_ctl_chr_.empty()) {
            try {
                trainer.unsubscribe(trainer_ftms_svc_, trainer_ctl_chr_);
            } catch (const std::exception&) {
            }
        }
        if (!trainer_bike_chr_.empty()) {
            try {
                trainer.unsubscribe(trainer_ftms_svc_, trainer_bike_chr_);
            } catch (const std::exception&) {
            }
        }
        if (!trainer_cps_chr_.empty()) {
            try {
                trainer.unsubscribe(trainer_cps_svc_, trainer_cps_chr_);
            } catch (const std::exception&) {
            }
        }
        if (link_up(trainer)) {
            try {
                trainer.disconnect();
            } catch (const std::exception&) {
            }
        }
        trainer_ftms_svc_.clear();
        trainer_bike_chr_.clear();
        trainer_cps_svc_.clear();
        trainer_cps_chr_.clear();
        trainer_ctl_chr_.clear();
        ctl_write_request_ = false;
        ctrl_.reset();
        trainer_connected_.store(false);
    }

    void disconnect_hr_link() {
        Peripheral& strap = links_[kHeartRate].peripheral;
        if (!hr_chr_.empty()) {
            try {
                strap.unsubscribe(hr_svc_, hr_chr_);
            } catch (const std::exception&) {
            }
        }
        if (link_up(strap)) {
            try {
                strap.disconnect();
            } catch (const std::exception&) {
            }
        }
        hr_svc_.clear();
        hr_chr_.clear();
    }

    void disconnect_cadence_link() {
        Peripheral& cadence = links_[kCadence].peripheral;
        if (!csc_chr_.empty()) {
            try {
                cadence.unsubscribe(csc_svc_, csc_chr_);
            } catch (const std::exception&) {
            }
        }
        if (link_up(cadence)) {
            try {
                cadence.disconnect();
            } catch (const std::exception&) {
            }
        }
        csc_svc_.clear();
        csc_chr_.clear();
        cadence_sensor_connected_.store(false);
    }

    // Tear down one slot only; other slots' links are untouched.
    void disconnect_slot(DeviceKind kind) {
        switch (kind) {
            case DeviceKind::Trainer:
                disconnect_trainer_link();
                break;
            case DeviceKind::HeartRate:
                disconnect_hr_link();
                break;
            case DeviceKind::Cadence:
                disconnect_cadence_link();
                break;
        }
        clear_active(kind);
        clear_cache_for(kind);
        LinkState& link = links_[slot_index(kind)];
        link.active = false;
        link.miss = 0;
        link.peripheral = Peripheral();
    }

    bool connect_trainer(Peripheral& candidate) {
        try {
            trainer_ftms_svc_.clear();
            trainer_bike_chr_.clear();
            trainer_cps_svc_.clear();
            trainer_cps_chr_.clear();
            trainer_ctl_chr_.clear();
            ctl_write_request_ = false;
            ctrl_.reset();
            std::printf("[ble] connecting to trainer %s (%s)\n",
                        candidate.identifier().c_str(), candidate.address().c_str());
            if (!link_up(candidate)) candidate.connect();
            if (!link_up(candidate)) {
                std::printf("[ble] trainer connect failed, retrying\n");
                return false;
            }
            std::printf("[ble] trainer connected\n");

            bool ctl_indicate = false;
            bool ctl_notify = false;
            try {
                for (auto& svc : candidate.services()) {
                    const std::string su = svc.uuid();
                    if (uuid_eq(su, "1826")) {
                        trainer_ftms_svc_ = su;
                        for (auto& ch : svc.characteristics()) {
                            if (uuid_eq(ch.uuid(), "2ad2")) {
                                trainer_bike_chr_ = ch.uuid();
                            } else if (uuid_eq(ch.uuid(), "2ad9")) {
                                trainer_ctl_chr_ = ch.uuid();
                                ctl_write_request_ = ch.can_write_request();
                                ctl_indicate = ch.can_indicate();
                                ctl_notify = ch.can_notify();
                            }
                        }
                    } else if (uuid_eq(su, "1818")) {
                        trainer_cps_svc_ = su;
                        for (auto& ch : svc.characteristics()) {
                            if (uuid_eq(ch.uuid(), "2a63")) trainer_cps_chr_ = ch.uuid();
                        }
                    }
                }
            } catch (const std::exception& e) {
                std::printf("[ble] service discovery failed: %s\n", e.what());
            }

            // Control point indications must be subscribed before the first
            // command, otherwise the trainer's ACK is dropped.
            ctrl_.set_available(!trainer_ctl_chr_.empty());
            if (!trainer_ctl_chr_.empty() && (ctl_indicate || ctl_notify)) {
                try {
                    auto cb = [this](ByteArray payload) { on_control(payload); };
                    if (ctl_indicate) {
                        candidate.indicate(trainer_ftms_svc_, trainer_ctl_chr_, cb);
                    } else {
                        candidate.notify(trainer_ftms_svc_, trainer_ctl_chr_, cb);
                    }
                    std::printf("[ble] subscribed to FTMS Control Point\n");
                } catch (const std::exception& e) {
                    std::printf("[ble] control point subscribe failed: %s\n", e.what());
                }
            } else if (!trainer_ctl_chr_.empty()) {
                std::printf("[ble] control point has no indicate/notify\n");
            }

            if (!trainer_bike_chr_.empty()) {
                try {
                    candidate.notify(trainer_ftms_svc_, trainer_bike_chr_,
                                     [this](ByteArray payload) { on_bike(payload); });
                    std::printf("[ble] subscribed to FTMS Indoor Bike Data\n");
                } catch (const std::exception& e) {
                    std::printf("[ble] FTMS subscribe failed: %s\n", e.what());
                }
            } else if (!trainer_cps_chr_.empty()) {
                try {
                    candidate.notify(trainer_cps_svc_, trainer_cps_chr_,
                                     [this](ByteArray payload) { on_cps(payload); });
                    std::printf("[ble] subscribed to Cycling Power Measurement\n");
                } catch (const std::exception& e) {
                    std::printf("[ble] CPS subscribe failed: %s\n", e.what());
                }
            } else {
                std::printf("[ble] trainer has no usable data characteristic\n");
            }

            trainer_connected_.store(true);
            set_active(DeviceKind::Trainer, candidate.identifier());
            return true;
        } catch (const std::exception& e) {
            std::printf("[ble] trainer connect failed: %s\n", e.what());
            disconnect_trainer_link();
            return false;
        }
    }

    bool connect_hr(Peripheral& candidate) {
        try {
            hr_svc_.clear();
            hr_chr_.clear();
            std::printf("[ble] connecting to HR %s (%s)\n",
                        candidate.identifier().c_str(), candidate.address().c_str());
            if (!link_up(candidate)) candidate.connect();
            if (!link_up(candidate)) {
                std::printf("[ble] HR connect failed\n");
                return false;
            }
            for (auto& svc : candidate.services()) {
                const std::string su = svc.uuid();
                if (uuid_eq(su, "180d")) {
                    hr_svc_ = su;
                    for (auto& ch : svc.characteristics()) {
                        if (uuid_eq(ch.uuid(), "2a37")) hr_chr_ = ch.uuid();
                    }
                }
            }
            if (hr_chr_.empty()) {
                std::printf("[ble] HR sensor has no measurement characteristic\n");
                disconnect_hr_link();
                return false;
            }
            candidate.notify(hr_svc_, hr_chr_,
                             [this](ByteArray payload) { on_hr(payload); });
            set_active(DeviceKind::HeartRate, candidate.identifier());
            std::printf("[ble] subscribed to Heart Rate Measurement\n");
            return true;
        } catch (const std::exception& e) {
            std::printf("[ble] HR connect failed: %s\n", e.what());
            disconnect_hr_link();
            return false;
        }
    }

    bool connect_cadence(Peripheral& candidate) {
        try {
            csc_svc_.clear();
            csc_chr_.clear();
            std::printf("[ble] connecting to cadence %s (%s)\n",
                        candidate.identifier().c_str(), candidate.address().c_str());
            if (!link_up(candidate)) candidate.connect();
            if (!link_up(candidate)) {
                std::printf("[ble] cadence connect failed\n");
                return false;
            }
            for (auto& svc : candidate.services()) {
                const std::string su = svc.uuid();
                if (uuid_eq(su, "1816")) {
                    csc_svc_ = su;
                    for (auto& ch : svc.characteristics()) {
                        if (uuid_eq(ch.uuid(), "2a5b")) csc_chr_ = ch.uuid();
                    }
                }
            }
            if (csc_chr_.empty()) {
                std::printf("[ble] cadence sensor has no CSC characteristic\n");
                disconnect_cadence_link();
                return false;
            }
            candidate.notify(csc_svc_, csc_chr_,
                             [this](ByteArray payload) { on_csc(payload); });
            cadence_sensor_connected_.store(true);
            set_active(DeviceKind::Cadence, candidate.identifier());
            std::printf("[ble] subscribed to CSC Measurement\n");
            return true;
        } catch (const std::exception& e) {
            std::printf("[ble] cadence connect failed: %s\n", e.what());
            disconnect_cadence_link();
            return false;
        }
    }

    bool connect_slot(DeviceKind kind, Peripheral candidate) {
        LinkState& link = links_[slot_index(kind)];
        link.peripheral = candidate;
        const bool ok = [&] {
            switch (kind) {
                case DeviceKind::Trainer:
                    return connect_trainer(link.peripheral);
                case DeviceKind::HeartRate:
                    return connect_hr(link.peripheral);
                case DeviceKind::Cadence:
                    return connect_cadence(link.peripheral);
            }
            return false;
        }();
        if (!ok) {
            disconnect_slot(kind);
            return false;
        }
        link.active = true;
        link.miss = 0;
        return true;
    }

    // ---- Scanning (worker thread only, non-blocking) ----------------------

    bool start_scan(SimpleBLE::Adapter& adapter, Clock::time_point now) {
        if (scanning_) return true;
        try {
            adapter.scan_start();
        } catch (const std::exception& e) {
            std::printf("[ble] scan start failed: %s\n", e.what());
            return false;
        }
        scanning_ = true;
        scan_deadline_ = now + std::chrono::milliseconds(cfg_.scan_ms);
        std::printf("[ble] scanning for %d s...\n", cfg_.scan_ms / 1000);
        return true;
    }

    // Classify fresh scan results, refresh discovery/candidates, and merge them
    // into the cached device list. Never touches active links.
    std::array<std::optional<Peripheral>, 3> process_scan_results(
        std::vector<Peripheral>& results) {
        std::string trainer_override, hr_override, cadence_override;
        {
            std::lock_guard<std::mutex> lock(cfg_m_);
            trainer_override = overrides_[kTrainer];
            hr_override = overrides_[kHeartRate];
            cadence_override = overrides_[kCadence];
        }

        std::array<std::optional<Peripheral>, 3> candidates;
        std::vector<DeviceInfo> discovered;
        discovered.reserve(results.size());
        int best_trainer_score = 0;

        for (auto& p : results) {
            ParsedAdvert adv = classify(p);
            if (!adv.known) continue;

            DeviceInfo d;
            d.kind = adv.kind;
            d.rssi = clamp_rssi(p);
            d.id = p.identifier();
            d.name = p.identifier();
            d.connected = false;
            discovered.push_back(d);

            switch (adv.kind) {
                case DeviceKind::Trainer: {
                    const int score = adv.has_ftms ? 3 : 2;
                    if (!trainer_override.empty()) {
                        if (d.id == trainer_override) candidates[kTrainer] = p;
                    } else if (score > best_trainer_score && matches(p, cfg_.trainer_id)) {
                        candidates[kTrainer] = p;
                        best_trainer_score = score;
                    }
                    break;
                }
                case DeviceKind::HeartRate:
                    if (!candidates[kHeartRate]) {
                        if (!hr_override.empty()) {
                            if (d.id == hr_override) candidates[kHeartRate] = p;
                        } else if (matches(p, cfg_.hr_id)) {
                            candidates[kHeartRate] = p;
                        }
                    }
                    break;
                case DeviceKind::Cadence:
                    if (!candidates[kCadence]) {
                        if (!cadence_override.empty()) {
                            if (d.id == cadence_override) candidates[kCadence] = p;
                        } else if (matches(p, cfg_.cadence_id)) {
                            candidates[kCadence] = p;
                        }
                    }
                    break;
            }
        }

        // Merge fresh scan entries with currently active links: connected
        // peripherals often stop advertising, so preserve them as connected.
        {
            std::lock_guard<std::mutex> lock(dev_m_);
            auto previous = std::move(devices_);
            for (auto& d : discovered) {
                d.connected = active_ids_[slot_index(d.kind)] == d.id;
            }
            for (int idx = 0; idx < 3; ++idx) {
                const DeviceKind kind = static_cast<DeviceKind>(idx);
                const std::string& id = active_ids_[idx];
                if (id.empty()) continue;
                bool present = false;
                for (const auto& d : discovered) {
                    if (d.kind == kind && d.id == id) {
                        present = true;
                        break;
                    }
                }
                if (present) continue;
                DeviceInfo d;
                d.kind = kind;
                d.id = id;
                d.name = id;
                d.rssi = 0;
                d.connected = true;
                for (const auto& old : previous) {
                    if (old.kind == kind && old.id == id) {
                        d.name = old.name;
                        d.rssi = old.rssi;
                        break;
                    }
                }
                discovered.insert(discovered.begin(), std::move(d));
            }
            devices_ = std::move(discovered);
        }
        return candidates;
    }

    void finish_scan(SimpleBLE::Adapter& adapter, Clock::time_point now) {
        try {
            adapter.scan_stop();
        } catch (const std::exception&) {
        }
        scanning_ = false;

        std::vector<Peripheral> results;
        try {
            results = adapter.scan_get_results();
        } catch (const std::exception& e) {
            std::printf("[ble] scan results failed: %s\n", e.what());
            for (auto& link : links_) {
                if (!link.active && link.auto_retry) link.next_attempt = now + std::chrono::seconds(2);
            }
            return;
        }

        const auto candidates = process_scan_results(results);
        const DeviceKind kinds[3] = {DeviceKind::Trainer, DeviceKind::HeartRate,
                                     DeviceKind::Cadence};
        for (int idx = 0; idx < 3; ++idx) {
            LinkState& link = links_[idx];
            if (link.active) continue;
            if (now < link.next_attempt) continue;
            const DeviceKind kind = kinds[idx];
            if (!candidates[idx]) {
                if (kind == DeviceKind::Trainer) {
                    std::printf("[ble] no FTMS/CPS trainer found, retrying\n");
                }
                if (link.auto_retry) link.next_attempt = now + std::chrono::seconds(2);
                continue;
            }
            if (connect_slot(kind, *candidates[idx])) {
                link.auto_retry = true;
                link.next_attempt = Clock::now();
            } else {
                link.auto_retry = true;
                link.next_attempt = Clock::now() + std::chrono::seconds(3);
            }
        }
    }

    // ---- Worker state machine ---------------------------------------------

    void handle_link_health(Clock::time_point now) {
        const DeviceKind kinds[3] = {DeviceKind::Trainer, DeviceKind::HeartRate,
                                     DeviceKind::Cadence};
        for (int idx = 0; idx < 3; ++idx) {
            LinkState& link = links_[idx];
            if (!link.active) continue;
            if (link_up(link.peripheral)) {
                link.miss = 0;
                continue;
            }
            if (++link.miss < 10) continue; // debounce 1 s
            switch (kinds[idx]) {
                case DeviceKind::Trainer:
                    std::printf("[ble] trainer disconnected, will reconnect\n");
                    break;
                case DeviceKind::HeartRate:
                    std::printf("[ble] HR sensor disconnected, will reconnect\n");
                    break;
                case DeviceKind::Cadence:
                    std::printf("[ble] cadence sensor disconnected, will reconnect\n");
                    break;
            }
            disconnect_slot(kinds[idx]);
            link.auto_retry = true;
            link.next_attempt = now + std::chrono::seconds(2);
        }
    }

    void handle_selection_changes(Clock::time_point now, const uint32_t gens[3],
                                  const std::string overrides[3]) {
        const DeviceKind kinds[3] = {DeviceKind::Trainer, DeviceKind::HeartRate,
                                     DeviceKind::Cadence};
        for (int idx = 0; idx < 3; ++idx) {
            if (gens[idx] == applied_gens_[idx]) continue;
            applied_gens_[idx] = gens[idx];
            if (links_[idx].active) {
                bool same = false;
                try {
                    same = links_[idx].peripheral.identifier() == overrides[idx];
                } catch (const std::exception&) {
                }
                // Pending selection was cancelled by re-selecting the device
                // that is already connected; leave the link untouched.
                if (same) continue;
            }
            switch (kinds[idx]) {
                case DeviceKind::Trainer:
                    std::printf("[ble] switching trainer to %s\n", overrides[idx].c_str());
                    break;
                case DeviceKind::HeartRate:
                    std::printf("[ble] switching HR sensor to %s\n", overrides[idx].c_str());
                    break;
                case DeviceKind::Cadence:
                    std::printf("[ble] switching cadence sensor to %s\n",
                                overrides[idx].c_str());
                    break;
            }
            if (links_[idx].active) disconnect_slot(kinds[idx]);
            links_[idx].auto_retry = true;
            links_[idx].next_attempt = now;
        }
    }

    void apply_erg_targets() {
        int watts = -1;
        if (!ctrl_.take_desired(watts)) return;
        const bool redundant = ctrl_.has_control() &&
                               watts == ctrl_.target_w() &&
                               ctrl_.erg_active() == (watts > 0);
        if (redundant) return;
        Peripheral& trainer = links_[kTrainer].peripheral;
        if (trainer_ftms_svc_.empty() || trainer_ctl_chr_.empty()) {
            std::printf("[ble] ERG ignored: trainer has no control point\n");
        } else if (!ctrl_.has_control() &&
                   !request_control(trainer, trainer_ftms_svc_, trainer_ctl_chr_)) {
            std::printf("[ble] ERG ignored: control not granted\n");
        } else if (send_target_power(trainer, trainer_ftms_svc_, trainer_ctl_chr_, watts)) {
            ctrl_.apply_target(watts);
        }
    }

    void begin_session() {
        const auto now = Clock::now();
        std::string overrides[3];
        uint32_t gens[3];
        {
            std::lock_guard<std::mutex> lock(cfg_m_);
            for (int i = 0; i < 3; ++i) {
                overrides[i] = overrides_[i];
                gens[i] = select_gens_[i];
            }
            scan_seen_ = scan_gen_;
        }
        scanning_ = false;
        for (int i = 0; i < 3; ++i) {
            links_[i].peripheral = Peripheral();
            links_[i].active = false;
            links_[i].auto_retry = (i == kTrainer) || !overrides[i].empty();
            links_[i].miss = 0;
            links_[i].next_attempt = now;
            applied_gens_[i] = gens[i];
        }
        trainer_connected_.store(false);
        cadence_sensor_connected_.store(false);
        ctrl_.reset();
    }

    void cleanup_session(SimpleBLE::Adapter* adapter) {
        if (scanning_ && adapter) {
            try {
                adapter->scan_stop();
            } catch (const std::exception&) {
            }
        }
        scanning_ = false;
        for (int i = 0; i < 3; ++i) {
            disconnect_slot(static_cast<DeviceKind>(i));
        }
        trainer_connected_.store(false);
        cadence_sensor_connected_.store(false);
        ctrl_.reset();
    }

    void step_session(SimpleBLE::Adapter& adapter) {
        const auto now = Clock::now();

        // 1. Link health (each slot independently, debounced).
        handle_link_health(now);

        // 2. Apply per-slot selection changes.
        uint32_t gens[3];
        uint32_t scan_gen = 0;
        std::string overrides[3];
        {
            std::lock_guard<std::mutex> lock(cfg_m_);
            for (int i = 0; i < 3; ++i) {
                gens[i] = select_gens_[i];
                overrides[i] = overrides_[i];
            }
            scan_gen = scan_gen_;
        }
        handle_selection_changes(now, gens, overrides);

        // 3. Non-blocking scan management.
        if (scan_gen != scan_seen_) {
            scan_seen_ = scan_gen;
            if (scanning_) {
                try {
                    adapter.scan_stop();
                } catch (const std::exception&) {
                }
                scanning_ = false;
            }
            for (auto& link : links_) {
                if (!link.active) link.next_attempt = now;
            }
            if (!start_scan(adapter, now)) {
                for (auto& link : links_) {
                    if (!link.active) link.next_attempt = now + std::chrono::seconds(2);
                }
            }
        } else if (scanning_) {
            if (now >= scan_deadline_) finish_scan(adapter, now);
        } else {
            bool need_scan = false;
            for (const auto& link : links_) {
                if (!link.active && link.auto_retry && now >= link.next_attempt) {
                    need_scan = true;
                    break;
                }
            }
            if (need_scan && !start_scan(adapter, now)) {
                for (auto& link : links_) {
                    if (!link.active && link.auto_retry) {
                        link.next_attempt = now + std::chrono::seconds(2);
                    }
                }
            }
        }

        // 4. Trainer ERG target writes (only depend on the trainer slot).
        if (links_[kTrainer].active) apply_erg_targets();
    }

    void sleep_retry() {
        for (int i = 0; i < 20 && run_.load(); ++i) {
            std::this_thread::sleep_for(std::chrono::milliseconds(100));
        }
    }

    void worker() {
        while (run_.load()) {
            try {
                auto adapters = SimpleBLE::Adapter::get_adapters();
                if (adapters.empty()) {
                    std::printf("[ble] no Bluetooth adapter, retrying\n");
                    sleep_retry();
                    continue;
                }
                auto& adapter = adapters.front();
                if (!adapter.is_powered()) {
                    std::printf("[ble] Bluetooth not enabled (or permission denied), retrying\n");
                    sleep_retry();
                    continue;
                }
                // Keep the adapter vector/reference alive for cleanup_session()
                // even if a session step throws.
                try {
                    begin_session();
                    while (run_.load()) {
                        step_session(adapter);
                        std::this_thread::sleep_for(std::chrono::milliseconds(100));
                    }
                    cleanup_session(&adapter);
                } catch (const std::exception& e) {
                    trainer_connected_.store(false);
                    std::printf("[ble] error: %s\n", e.what());
                    cleanup_session(&adapter);
                    sleep_retry();
                }
            } catch (const std::exception& e) {
                trainer_connected_.store(false);
                std::printf("[ble] error: %s\n", e.what());
                sleep_retry();
            }
        }
        trainer_connected_.store(false);
    }

    // ---- Configuration / shared state -------------------------------------
    BleConfig cfg_;
    std::thread thread_;
    std::atomic<bool> run_{false};
    std::atomic<bool> trainer_connected_{false};
    std::atomic<bool> cadence_sensor_connected_{false};

    std::mutex cfg_m_;
    std::string overrides_[3]; // trainer, HR, cadence (empty = auto-select)
    uint32_t select_gens_[3] = {0, 0, 0};
    uint32_t scan_gen_ = 0;

    mutable std::mutex dev_m_;
    std::vector<DeviceInfo> devices_; // guarded by dev_m_
    std::string active_ids_[3];       // guarded by dev_m_

    std::mutex cache_m_;
    MetricCaches cache_;
    double distance_m_ = 0.0;
    std::optional<Clock::time_point> last_speed_tp_;
    ble::CrankCadence crank_;
    ble::CrankCadence cadence_crank_;
    ble::ControlPoint ctrl_;

    // Worker-thread-only state.
    std::array<LinkState, 3> links_;
    std::string trainer_ftms_svc_, trainer_bike_chr_, trainer_cps_svc_,
        trainer_cps_chr_, trainer_ctl_chr_;
    std::string hr_svc_, hr_chr_;
    std::string csc_svc_, csc_chr_;
    bool ctl_write_request_ = false;
    bool scanning_ = false;
    Clock::time_point scan_deadline_{};
    uint32_t scan_seen_ = 0;
    uint32_t applied_gens_[3] = {0, 0, 0};
};

#endif // HAVE_SIMPLEBLE

} // namespace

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
