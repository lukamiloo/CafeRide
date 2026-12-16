// Real BLE source built on SimpleBLE.
//
// Threading: SimpleBLE's scan/connect/notify calls can block for seconds, so
// all of them live on one dedicated worker thread. Notification callbacks only
// update a mutex-guarded cache; the 10 Hz WebSocket poll loop calls latest()
// and never touches SimpleBLE.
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

struct Sample {
    float value = 0.f;
    uint32_t ts = 0;
};

class BleSensorSource final : public SensorSource, public TrainerControl,
                              public DeviceSwitcher {
public:
    explicit BleSensorSource(BleConfig cfg) : cfg_(std::move(cfg)) {
        // Seed the selector overrides from the last saved selection so the app
        // reconnects the same sensors on launch. An explicit CLI filter still
        // acts as a fallback when nothing is saved.
        const auto saved = load_selection();
        if (!saved.trainer_id.empty()) trainer_override_ = saved.trainer_id;
        if (!saved.hr_id.empty()) hr_override_ = saved.hr_id;
        if (!saved.cadence_id.empty()) cadence_override_ = saved.cadence_id;
    }
    ~BleSensorSource() override { stop(); }

    // ---- SensorSource -----------------------------------------------------
    const std::vector<SensorInfo>& sensors() const override {
        return default_sensors();
    }

    bool latest(uint16_t /*sensor_id*/, uint8_t metric, float& value_out,
                uint32_t& timestamp_ms_out) override {
        if (!connected_.load()) return false;
        std::lock_guard<std::mutex> lock(cache_m_);
        if (metric >= cache_.size() || !cache_[metric]) return false;
        value_out = cache_[metric]->value;
        timestamp_ms_out = cache_[metric]->ts;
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
        connected_.store(false);
        ctrl_.reset();
    }

    bool is_connected() const override { return connected_.load(); }

    // ---- TrainerControl ---------------------------------------------------
    bool has_control() const override { return ctrl_.has_control(); }
    bool control_available() const override { return ctrl_.available(); }
    bool erg_active() const override { return ctrl_.erg_active(); }
    int target_power() const override { return ctrl_.target_w(); }

    bool set_target_power(int watts) override {
        if (!connected_.load()) return false;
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
        std::lock_guard<std::mutex> lock(switch_m_);
        refresh_ = true;
    }

    bool select(const std::string& id, DeviceKind kind) override {
        {
            // The selector must name a device we've actually seen.
            std::lock_guard<std::mutex> lock(dev_m_);
            bool found = false;
            for (const auto& d : devices_) {
                if (d.id == id && d.kind == kind) {
                    found = true;
                    break;
                }
            }
            if (!found) return false;
        }
        StoredSelection saved;
        {
            std::lock_guard<std::mutex> lock(switch_m_);
            // Selecting the device we're already connected to is a no-op.
            if ((kind == DeviceKind::Trainer && active_trainer_id_ == id) ||
                (kind == DeviceKind::HeartRate && active_hr_id_ == id) ||
                (kind == DeviceKind::Cadence && active_cadence_id_ == id)) {
                return true;
            }
            switch (kind) {
                case DeviceKind::Trainer:
                    trainer_override_ = id;
                    break;
                case DeviceKind::HeartRate:
                    hr_override_ = id;
                    break;
                case DeviceKind::Cadence:
                    cadence_override_ = id;
                    break;
            }
            reconnect_ = true;
            saved = {trainer_override_, hr_override_, cadence_override_};
        }
        // Persist outside the lock so the next launch auto-reconnects this set.
        save_selection(saved);
        return true;
    }

private:
    void set_metric(uint8_t metric, float value, uint32_t ts) {
        if (metric >= cache_.size()) return;
        std::lock_guard<std::mutex> lock(cache_m_);
        cache_[metric] = Sample{value, ts};
    }

    void on_bike(const ByteArray& b) {
        auto s = ble::parse_indoor_bike(to_span(b));
        if (!s) return;

        const auto now = Clock::now();
        const uint32_t ts = to_ms(now);
        std::lock_guard<std::mutex> lock(cache_m_);
        if (s->power_w) cache_[METRIC_POWER] = Sample{*s->power_w, ts};
        // A dedicated cadence sensor takes precedence over the trainer's.
        if (s->cadence_rpm && !cadence_external_.load()) {
            cache_[METRIC_CADENCE] = Sample{*s->cadence_rpm, ts};
        }
        if (s->speed_mps) {
            // Derive session distance from speed; the trainer's own odometer is
            // not trustworthy (see docs/ARCHITECTURE.md, Phase 2a findings). Use
            // a steady clock rather than the wrapping 32-bit wire timestamp.
            if (last_speed_tp_) {
                const double dt =
                    std::chrono::duration<double>(now - *last_speed_tp_).count();
                if (dt > 0.0 && dt < 2.0) {
                    distance_m_ += double(*s->speed_mps) * dt;
                }
            }
            last_speed_tp_ = now;
            cache_[METRIC_SPEED] = Sample{*s->speed_mps, ts};
            cache_[METRIC_DISTANCE] = Sample{float(distance_m_), ts};
        }
    }

    void on_cps(const ByteArray& b) {
        auto s = ble::parse_cycling_power(to_span(b));
        if (!s) return;
        set_metric(METRIC_POWER, s->power_w, now_ms());
        if (s->crank_revs && s->crank_time1024 && !cadence_external_.load()) {
            if (auto rpm = crank_.update(*s->crank_revs, *s->crank_time1024)) {
                set_metric(METRIC_CADENCE, *rpm, now_ms());
            }
        }
    }

    void on_hr(const ByteArray& b) {
        auto bpm = ble::parse_heart_rate(to_span(b));
        if (bpm) set_metric(METRIC_HEART_RATE, *bpm, now_ms());
    }

    // Cycling Speed and Cadence (0x2A5B) from a dedicated cadence sensor.
    void on_csc(const ByteArray& b) {
        auto s = ble::parse_csc(to_span(b));
        if (!s) return;
        if (s->crank_revs && s->crank_time1024) {
            if (auto rpm = cadence_crank_.update(*s->crank_revs, *s->crank_time1024)) {
                set_metric(METRIC_CADENCE, *rpm, now_ms());
            }
        }
    }

    // ---- FTMS control point ------------------------------------------------
    void on_control(const ByteArray& payload) {
        ctrl_.on_indication(to_span(payload));
    }

    // FTMS control point writes must reach the trainer as a Write Request so
    // it acknowledges them (the Hammer advertises write + indicate).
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

    // Peripherals resolved from the last scan, one optional candidate per kind.
    struct Resolved {
        Peripheral trainer;
        bool have_trainer = false;
        Peripheral strap;
        bool have_strap = false;
        Peripheral cadence;
        bool have_cadence = false;
    };

    // Scan, refresh the device cache, and resolve which trainer/HR/cadence to
    // connect to. Honors any overrides set by select(); otherwise auto-picks
    // the best trainer / first strap / first cadence sensor. Consumes the
    // reconnect and refresh flags.
    Resolved scan_and_resolve(SimpleBLE::Adapter& adapter) {
        std::printf("[ble] scanning for %d s...\n", cfg_.scan_ms / 1000);
        adapter.scan_for(cfg_.scan_ms);
        auto results = adapter.scan_get_results();

        std::string t_override, h_override, c_override;
        {
            std::lock_guard<std::mutex> lock(switch_m_);
            t_override = trainer_override_;
            h_override = hr_override_;
            c_override = cadence_override_;
            reconnect_ = false;
            refresh_ = false;
        }

        Resolved res;
        std::vector<DeviceInfo> discovered;
        int best_score = 0;
        for (auto& p : results) {
            bool has_ftms = false, has_cps = false, has_csc = false, is_hr = false;
            try {
                for (auto& svc : p.services()) {
                    const std::string u = svc.uuid();
                    if (uuid_eq(u, "1826")) has_ftms = true;
                    else if (uuid_eq(u, "1818")) has_cps = true;
                    else if (uuid_eq(u, "1816")) has_csc = true;
                    else if (uuid_eq(u, "180d")) is_hr = true;
                }
            } catch (const std::exception&) {
                continue; // advertisement not available
            }

            // Classify each device into exactly one kind (trainer > cadence >
            // heart rate) so a single device is never used for two roles.
            DeviceKind kind;
            if (has_ftms || has_cps) kind = DeviceKind::Trainer;
            else if (has_csc) kind = DeviceKind::Cadence;
            else if (is_hr) kind = DeviceKind::HeartRate;
            else continue;

            DeviceInfo d;
            d.kind = kind;
            d.rssi = clamp_rssi(p);
            d.id = p.identifier();
            d.name = p.identifier();
            d.connected = false;
            discovered.push_back(d);

            switch (kind) {
                case DeviceKind::Trainer: {
                    const int score = has_ftms ? 3 : 2;
                    if (!t_override.empty()) {
                        if (p.identifier() == t_override) {
                            res.trainer = p;
                            res.have_trainer = true;
                        }
                    } else if (score > best_score && matches(p, cfg_.trainer_id)) {
                        res.trainer = p;
                        res.have_trainer = true;
                        best_score = score;
                    }
                    break;
                }
                case DeviceKind::Cadence:
                    if (!res.have_cadence) {
                        if (!c_override.empty()) {
                            if (p.identifier() == c_override) {
                                res.cadence = p;
                                res.have_cadence = true;
                            }
                        } else if (matches(p, cfg_.cadence_id)) {
                            res.cadence = p;
                            res.have_cadence = true;
                        }
                    }
                    break;
                case DeviceKind::HeartRate:
                    if (!res.have_strap) {
                        if (!h_override.empty()) {
                            if (p.identifier() == h_override) {
                                res.strap = p;
                                res.have_strap = true;
                            }
                        } else if (matches(p, cfg_.hr_id)) {
                            res.strap = p;
                            res.have_strap = true;
                        }
                    }
                    break;
            }
        }

        {
            std::lock_guard<std::mutex> lock(dev_m_);
            devices_ = std::move(discovered);
        }
        return res;
    }

    void mark_connected(const std::string& id, DeviceKind kind, bool connected) {
        std::lock_guard<std::mutex> lock(dev_m_);
        for (auto& d : devices_) {
            if (d.id == id && d.kind == kind) {
                d.connected = connected;
                return;
            }
        }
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

                auto res = scan_and_resolve(adapter);

                if (!res.have_trainer) {
                    std::printf("[ble] no FTMS/CPS trainer found, retrying\n");
                    sleep_retry();
                    continue;
                }
                Peripheral trainer = res.trainer;
                const bool have_strap = res.have_strap;
                Peripheral strap = res.strap;
                const bool have_cadence = res.have_cadence;
                Peripheral cadence = res.cadence;

                std::printf("[ble] connecting to trainer %s (%s)\n",
                            trainer.identifier().c_str(), trainer.address().c_str());
                trainer.connect();
                if (!trainer.is_connected()) {
                    std::printf("[ble] trainer connect failed, retrying\n");
                    sleep_retry();
                    continue;
                }
                connected_.store(true);
                std::printf("[ble] trainer connected\n");
                {
                    std::lock_guard<std::mutex> lock(switch_m_);
                    active_trainer_id_ = trainer.identifier();
                }
                mark_connected(active_trainer_id_, DeviceKind::Trainer, true);

                std::string ftms_svc, bike_chr, cps_svc, cps_chr, ctl_chr;
                std::string csc_svc, csc_chr;
                bool ctl_indicate = false;
                bool ctl_notify = false;
                try {
                    for (auto& svc : trainer.services()) {
                        const std::string su = svc.uuid();
                        if (uuid_eq(su, "1826")) {
                            ftms_svc = su;
                            for (auto& ch : svc.characteristics()) {
                                if (uuid_eq(ch.uuid(), "2ad2")) {
                                    bike_chr = ch.uuid();
                                } else if (uuid_eq(ch.uuid(), "2ad9")) {
                                    ctl_chr = ch.uuid();
                                    ctl_write_request_ = ch.can_write_request();
                                    ctl_indicate = ch.can_indicate();
                                    ctl_notify = ch.can_notify();
                                }
                            }
                        } else if (uuid_eq(su, "1818")) {
                            cps_svc = su;
                            for (auto& ch : svc.characteristics()) {
                                if (uuid_eq(ch.uuid(), "2a63")) cps_chr = ch.uuid();
                            }
                        }
                    }
                } catch (const std::exception& e) {
                    std::printf("[ble] service discovery failed: %s\n", e.what());
                }

                // Control point indications must be subscribed before the first
                // command, otherwise the trainer's ACK is dropped.
                ctrl_.set_available(!ctl_chr.empty());
                if (!ctl_chr.empty() && (ctl_indicate || ctl_notify)) {
                    try {
                        auto cb = [this](ByteArray payload) { on_control(payload); };
                        if (ctl_indicate) {
                            trainer.indicate(ftms_svc, ctl_chr, cb);
                        } else {
                            trainer.notify(ftms_svc, ctl_chr, cb);
                        }
                        std::printf("[ble] subscribed to FTMS Control Point\n");
                    } catch (const std::exception& e) {
                        std::printf("[ble] control point subscribe failed: %s\n", e.what());
                    }
                } else if (!ctl_chr.empty()) {
                    std::printf("[ble] control point has no indicate/notify\n");
                }

                if (!bike_chr.empty()) {
                    try {
                        trainer.notify(ftms_svc, bike_chr,
                                       [this](ByteArray payload) { on_bike(payload); });
                        std::printf("[ble] subscribed to FTMS Indoor Bike Data\n");
                    } catch (const std::exception& e) {
                        std::printf("[ble] FTMS subscribe failed: %s\n", e.what());
                    }
                } else if (!cps_chr.empty()) {
                    try {
                        trainer.notify(cps_svc, cps_chr,
                                       [this](ByteArray payload) { on_cps(payload); });
                        std::printf("[ble] subscribed to Cycling Power Measurement\n");
                    } catch (const std::exception& e) {
                        std::printf("[ble] CPS subscribe failed: %s\n", e.what());
                    }
                } else {
                    std::printf("[ble] trainer has no usable data characteristic\n");
                }

                // Companion sensors (HR, cadence) are optional: a failed connect
                // or a later drop must never tear down the trainer connection.
                bool strap_active = false;
                if (have_strap) {
                    try {
                        std::printf("[ble] connecting to HR %s (%s)\n",
                                    strap.identifier().c_str(), strap.address().c_str());
                        strap.connect();
                        if (strap.is_connected()) {
                            std::string hr_svc, hr_chr;
                            for (auto& svc : strap.services()) {
                                const std::string su = svc.uuid();
                                if (uuid_eq(su, "180d")) {
                                    hr_svc = su;
                                    for (auto& ch : svc.characteristics()) {
                                        if (uuid_eq(ch.uuid(), "2a37")) hr_chr = ch.uuid();
                                    }
                                }
                            }
                            if (!hr_chr.empty()) {
                                strap.notify(hr_svc, hr_chr,
                                             [this](ByteArray payload) { on_hr(payload); });
                                std::printf("[ble] subscribed to Heart Rate Measurement\n");
                                {
                                    std::lock_guard<std::mutex> lock(switch_m_);
                                    active_hr_id_ = strap.identifier();
                                }
                                mark_connected(active_hr_id_, DeviceKind::HeartRate, true);
                                strap_active = true;
                            }
                        }
                    } catch (const std::exception& e) {
                        std::printf("[ble] HR connect failed: %s\n", e.what());
                    }
                }

                bool cadence_active = false;
                if (have_cadence) {
                    try {
                        std::printf("[ble] connecting to cadence %s (%s)\n",
                                    cadence.identifier().c_str(), cadence.address().c_str());
                        cadence.connect();
                        if (cadence.is_connected()) {
                            for (auto& svc : cadence.services()) {
                                const std::string su = svc.uuid();
                                if (uuid_eq(su, "1816")) {
                                    csc_svc = su;
                                    for (auto& ch : svc.characteristics()) {
                                        if (uuid_eq(ch.uuid(), "2a5b")) csc_chr = ch.uuid();
                                    }
                                }
                            }
                            if (!csc_chr.empty()) {
                                cadence.notify(csc_svc, csc_chr,
                                               [this](ByteArray payload) { on_csc(payload); });
                                {
                                    std::lock_guard<std::mutex> lock(switch_m_);
                                    active_cadence_id_ = cadence.identifier();
                                }
                                mark_connected(active_cadence_id_, DeviceKind::Cadence, true);
                                cadence_external_.store(true);
                                cadence_active = true;
                                std::printf("[ble] subscribed to CSC Measurement\n");
                            }
                        }
                    } catch (const std::exception& e) {
                        std::printf("[ble] cadence connect failed: %s\n", e.what());
                    }
                }

                // Stay connected until the trainer really drops, a switch/refresh
                // is requested, or the app shuts down — applying the latest desired
                // ERG target in the meantime. Debounce the trainer link check so a
                // momentary is_connected() glitch doesn't tear the session down.
                int trainer_miss = 0;
                while (run_.load()) {
                    if (!trainer.is_connected()) {
                        if (++trainer_miss >= 3) break;
                    } else {
                        trainer_miss = 0;
                    }
                    int watts = -1;
                    if (ctrl_.take_desired(watts)) {
                        const bool redundant = ctrl_.has_control() &&
                                               watts == ctrl_.target_w() &&
                                               ctrl_.erg_active() == (watts > 0);
                        if (!redundant) {
                            if (ftms_svc.empty() || ctl_chr.empty()) {
                                std::printf("[ble] ERG ignored: trainer has no control point\n");
                            } else if (!ctrl_.has_control() &&
                                       !request_control(trainer, ftms_svc, ctl_chr)) {
                                std::printf("[ble] ERG ignored: control not granted\n");
                            } else if (send_target_power(trainer, ftms_svc, ctl_chr, watts)) {
                                ctrl_.apply_target(watts);
                            }
                        }
                    }

                    bool reconnect = false;
                    bool refresh = false;
                    {
                        std::lock_guard<std::mutex> lock(switch_m_);
                        reconnect = reconnect_;
                        refresh = refresh_;
                    }
                    // A switch to another device requires a disconnect + rescan,
                    // so break to the outer loop. Refresh just re-lists devices.
                    if (reconnect) {
                        std::lock_guard<std::mutex> lock(switch_m_);
                        reconnect_ = false;
                        break;
                    }
                    if (refresh) {
                        try {
                            (void)scan_and_resolve(adapter);
                        } catch (const std::exception& e) {
                            std::printf("[ble] refresh scan failed: %s\n", e.what());
                        }
                        std::string cur_trainer, cur_hr, cur_cadence;
                        {
                            std::lock_guard<std::mutex> lock(switch_m_);
                            cur_trainer = active_trainer_id_;
                            cur_hr = active_hr_id_;
                            cur_cadence = active_cadence_id_;
                        }
                        if (!cur_trainer.empty()) mark_connected(cur_trainer, DeviceKind::Trainer, true);
                        if (strap_active && !cur_hr.empty())
                            mark_connected(cur_hr, DeviceKind::HeartRate, true);
                        if (cadence_active && !cur_cadence.empty())
                            mark_connected(cur_cadence, DeviceKind::Cadence, true);
                    }

                    // A companion disconnect is non-fatal: keep the trainer (and
                    // the other sensor) running, just mark the companion gone.
                    if (strap_active && !strap.is_connected()) {
                        strap_active = false;
                        std::string old;
                        {
                            std::lock_guard<std::mutex> lock(switch_m_);
                            old = std::move(active_hr_id_);
                            active_hr_id_.clear();
                        }
                        if (!old.empty()) mark_connected(old, DeviceKind::HeartRate, false);
                        std::printf("[ble] HR sensor disconnected\n");
                    }
                    if (cadence_active && !cadence.is_connected()) {
                        cadence_active = false;
                        cadence_external_.store(false);
                        std::string old;
                        {
                            std::lock_guard<std::mutex> lock(switch_m_);
                            old = std::move(active_cadence_id_);
                            active_cadence_id_.clear();
                        }
                        if (!old.empty()) mark_connected(old, DeviceKind::Cadence, false);
                        std::printf("[ble] cadence sensor disconnected\n");
                    }

                    std::this_thread::sleep_for(std::chrono::milliseconds(100));
                }

                connected_.store(false);
                ctrl_.reset();
                cadence_external_.store(false);
                {
                    std::string old_trainer, old_hr, old_cadence;
                    {
                        std::lock_guard<std::mutex> lock(switch_m_);
                        old_trainer = std::move(active_trainer_id_);
                        old_hr = std::move(active_hr_id_);
                        old_cadence = std::move(active_cadence_id_);
                    }
                    if (!old_trainer.empty()) mark_connected(old_trainer, DeviceKind::Trainer, false);
                    if (!old_hr.empty()) mark_connected(old_hr, DeviceKind::HeartRate, false);
                    if (!old_cadence.empty()) mark_connected(old_cadence, DeviceKind::Cadence, false);
                }
                if (run_.load()) std::printf("[ble] trainer disconnected, rescanning\n");

                // Stop callbacks before the Peripheral objects go out of scope.
                if (!ctl_chr.empty()) {
                    try {
                        trainer.unsubscribe(ftms_svc, ctl_chr);
                    } catch (const std::exception&) {
                    }
                }
                if (!bike_chr.empty()) {
                    try {
                        trainer.unsubscribe(ftms_svc, bike_chr);
                    } catch (const std::exception&) {
                    }
                }
                if (!cps_chr.empty()) {
                    try {
                        trainer.unsubscribe(cps_svc, cps_chr);
                    } catch (const std::exception&) {
                    }
                }
                if (strap_active && strap.is_connected()) {
                    try {
                        strap.disconnect();
                    } catch (const std::exception&) {
                    }
                }
                if (!csc_chr.empty()) {
                    try {
                        cadence.unsubscribe(csc_svc, csc_chr);
                    } catch (const std::exception&) {
                    }
                }
                if (cadence_active && cadence.is_connected()) {
                    try {
                        cadence.disconnect();
                    } catch (const std::exception&) {
                    }
                }
                if (trainer.is_connected()) {
                    try {
                        trainer.disconnect();
                    } catch (const std::exception&) {
                    }
                }
                std::this_thread::sleep_for(std::chrono::milliseconds(150));
            } catch (const std::exception& e) {
                connected_.store(false);
                std::printf("[ble] error: %s\n", e.what());
                sleep_retry();
            }
        }

        connected_.store(false);
    }

    BleConfig cfg_;
    std::thread thread_;
    std::atomic<bool> run_{false};
    std::atomic<bool> connected_{false};

    std::mutex cache_m_;
    std::array<std::optional<Sample>, 6> cache_;
    double distance_m_ = 0.0;
    std::optional<Clock::time_point> last_speed_tp_;

    ble::CrankCadence crank_;
    ble::CrankCadence cadence_crank_; // dedicated cadence sensor
    ble::ControlPoint ctrl_;

    bool ctl_write_request_ = false; // SimpleBLE write mode (request vs command)

    // Device discovery / switching state.
    mutable std::mutex dev_m_;
    std::vector<DeviceInfo> devices_;  // guarded by dev_m_
    std::mutex switch_m_;
    std::string trainer_override_;     // empty = auto-select
    std::string hr_override_;          // empty = auto-select
    std::string cadence_override_;     // empty = auto-select
    bool reconnect_ = false;           // switch requested
    bool refresh_ = false;             // re-list devices requested
    std::string active_trainer_id_;    // guarded by switch_m_
    std::string active_hr_id_;         // guarded by switch_m_
    std::string active_cadence_id_;    // guarded by switch_m_
    std::atomic<bool> cadence_external_{false}; // dedicated cadence wins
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
