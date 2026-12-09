// Real BLE source built on SimpleBLE.
//
// Threading: SimpleBLE's scan/connect/notify calls can block for seconds, so
// all of them live on one dedicated worker thread. Notification callbacks only
// update a mutex-guarded cache; the 10 Hz WebSocket poll loop calls latest()
// and never touches SimpleBLE.
#include "ble_source.hpp"
#include "device_switcher.hpp"
#include "trainer_control.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cctype>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <optional>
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

// ---- small BLE helpers ----------------------------------------------------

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

uint16_t le16(const ByteArray& b, size_t off) {
    return static_cast<uint16_t>(b[off]) | (static_cast<uint16_t>(b[off + 1]) << 8);
}

int16_t le16s(const ByteArray& b, size_t off) {
    return static_cast<int16_t>(le16(b, off));
}

bool matches(Peripheral& p, const std::string& filter) {
    if (filter.empty()) return true;
    const std::string needle = lower(filter);
    return lower(p.identifier()).find(needle) != std::string::npos ||
           lower(p.address()).find(needle) != std::string::npos;
}

// ---- FTMS Indoor Bike Data (0x2AD2) ---------------------------------------

struct BikeSample {
    bool has_speed = false;
    float speed_mps = 0.f;
    bool has_cadence = false;
    float cadence_rpm = 0.f;
    bool has_power = false;
    float power_w = 0.f;
};

// Fields follow the flags in spec order. We only keep speed/cadence/power;
// total distance is skipped (the Hammer's value is a suspect odometer).
std::optional<BikeSample> parse_bike(const ByteArray& b) {
    if (b.size() < 2) return std::nullopt;

    const uint16_t flags = le16(b, 0);
    size_t off = 2;
    auto need = [&](size_t n) { return off + n <= b.size(); };

    BikeSample s;

    if (!(flags & 0x0001)) { // instantaneous speed present
        if (!need(2)) return std::nullopt;
        s.has_speed = true;
        s.speed_mps = float(le16(b, off)) * 0.01f / 3.6f; // 0.01 km/h -> m/s
        off += 2;
    }
    if (flags & 0x0002) { // average speed
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0004) { // instantaneous cadence
        if (!need(2)) return std::nullopt;
        s.has_cadence = true;
        s.cadence_rpm = float(le16(b, off)) * 0.5f;
        off += 2;
    }
    if (flags & 0x0008) { // average cadence
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0010) { // total distance
        if (!need(3)) return std::nullopt;
        off += 3;
    }
    if (flags & 0x0020) { // resistance level
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0040) { // instantaneous power
        if (!need(2)) return std::nullopt;
        s.has_power = true;
        s.power_w = float(le16s(b, off));
        off += 2;
    }
    if (flags & 0x0080) { // average power
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0100) { // expended energy (u16 + u16 + u8)
        if (!need(5)) return std::nullopt;
        off += 5;
    }
    if (flags & 0x0200) { // heart rate
        if (!need(1)) return std::nullopt;
        off += 1;
    }
    if (flags & 0x0400) { // metabolic equivalent
        if (!need(1)) return std::nullopt;
        off += 1;
    }
    if (flags & 0x0800) { // elapsed time
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x1000) { // remaining time
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    return s;
}

// ---- source implementation ------------------------------------------------

struct Sample {
    float value = 0.f;
    uint32_t ts = 0;
};

class BleSensorSource final : public SensorSource, public TrainerControl,
                              public DeviceSwitcher {
public:
    explicit BleSensorSource(BleConfig cfg) : cfg_(std::move(cfg)) {}
    ~BleSensorSource() override { stop(); }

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
        cmd_cv_.notify_all();
        ctl_cv_.notify_all();
        if (thread_.joinable()) thread_.join();
        connected_.store(false);
        reset_control_state();
    }

    bool is_connected() const override { return connected_.load(); }

    // ---- TrainerControl ---------------------------------------------------
    bool has_control() const override { return has_control_.load(); }
    bool control_available() const override { return control_available_.load(); }
    bool erg_active() const override { return erg_active_.load(); }
    int target_power() const override { return target_w_.load(); }

    bool set_target_power(int watts) override {
        if (!connected_.load()) return false;
        std::lock_guard<std::mutex> lock(cmd_m_);
        desired_w_ = std::clamp(watts, 0, 2000);
        cmd_cv_.notify_all();
        return true;
    }

    void release_control() override {
        std::lock_guard<std::mutex> lock(cmd_m_);
        desired_w_ = 0;
        cmd_cv_.notify_all();
    }

    // ---- DeviceSwitcher ---------------------------------------------------
    std::vector<DeviceInfo> devices() const override {
        std::lock_guard<std::mutex> lock(dev_m_);
        return devices_;
    }

    void request_scan() override {
        {
            std::lock_guard<std::mutex> lock(switch_m_);
            refresh_ = true;
        }
        cmd_cv_.notify_all();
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
        {
            std::lock_guard<std::mutex> lock(switch_m_);
            // Selecting the device we're already connected to is a no-op.
            if ((kind == DeviceKind::Trainer && active_trainer_id_ == id) ||
                (kind == DeviceKind::HeartRate && active_hr_id_ == id)) {
                return true;
            }
            if (kind == DeviceKind::Trainer) trainer_override_ = id;
            else hr_override_ = id;
            reconnect_ = true;
        }
        cmd_cv_.notify_all();
        return true;
    }

private:
    // -1 = nothing pending, 0 = ERG off, >0 = target watts. Last write wins,
    // which is exactly how a UI slider should behave.
    int desired_w_ = -1;

    void set_metric(uint8_t metric, float value, uint32_t ts) {
        if (metric >= cache_.size()) return;
        std::lock_guard<std::mutex> lock(cache_m_);
        cache_[metric] = Sample{value, ts};
    }

    void on_bike(const ByteArray& b) {
        auto s = parse_bike(b);
        if (!s) return;

        const auto now = Clock::now();
        const uint32_t ts = to_ms(now);
        std::lock_guard<std::mutex> lock(cache_m_);
        if (s->has_power) cache_[METRIC_POWER] = Sample{s->power_w, ts};
        if (s->has_cadence) cache_[METRIC_CADENCE] = Sample{s->cadence_rpm, ts};
        if (s->has_speed) {
            // Derive session distance from speed; the trainer's own odometer is
            // not trustworthy (see ARCHITECTURE.md, Phase 2a findings). Use a
            // steady clock rather than the wrapping 32-bit wire timestamp.
            if (last_speed_tp_) {
                const double dt =
                    std::chrono::duration<double>(now - *last_speed_tp_).count();
                if (dt > 0.0 && dt < 2.0) {
                    distance_m_ += double(s->speed_mps) * dt;
                }
            }
            last_speed_tp_ = now;
            cache_[METRIC_SPEED] = Sample{s->speed_mps, ts};
            cache_[METRIC_DISTANCE] = Sample{float(distance_m_), ts};
        }
    }

    // Cycling Power Measurement (0x2A63): power always, cadence when the
    // optional crank-revolution field is present.
    void on_cps(const ByteArray& b) {
        if (b.size() < 4) return;
        const uint16_t flags = le16(b, 0);
        size_t off = 2;

        const float power = float(le16s(b, off));
        off += 2;
        set_metric(METRIC_POWER, power, now_ms());

        if (flags & 0x0001) off += 1; // pedal power balance
        if (flags & 0x0004) off += 2; // accumulated torque
        if (flags & 0x0010) off += 6; // wheel revolution data
        if (flags & 0x0020) {         // crank revolution data
            if (off + 4 > b.size()) return;
            const uint16_t revs = le16(b, off);
            const uint16_t time = le16(b, off + 2);
            if (have_crank_) {
                const uint16_t drev = static_cast<uint16_t>(revs - last_crank_revs_);
                const uint16_t dt = static_cast<uint16_t>(time - last_crank_time_);
                if (dt > 0 && dt < 4096) { // ignore gaps longer than ~4 s
                    const double rpm = (double(drev) / (double(dt) / 1024.0)) * 60.0;
                    if (rpm >= 0.0 && rpm < 250.0) {
                        set_metric(METRIC_CADENCE, float(rpm), now_ms());
                    }
                }
            }
            last_crank_revs_ = revs;
            last_crank_time_ = time;
            have_crank_ = true;
        }
    }

    // Heart Rate Measurement (0x2A37).
    void on_hr(const ByteArray& b) {
        if (b.size() < 2) return;
        const uint8_t flags = b[0];
        float bpm = 0.f;
        if (flags & 0x01) {
            if (b.size() < 3) return;
            bpm = float(le16(b, 1));
        } else {
            bpm = float(b[1]);
        }
        if (bpm > 0.f) set_metric(METRIC_HEART_RATE, bpm, now_ms());
    }

    // ---- FTMS control point ------------------------------------------------
    // Responses arrive as indications on SimpleBLE's dispatch thread. We keep
    // only the most recent one and wake the worker that is waiting for it.
    void on_control(const ByteArray& payload) {
        {
            std::lock_guard<std::mutex> lock(ctl_m_);
            ctl_resp_ = payload;
        }
        ctl_cv_.notify_all();
    }

    std::optional<ByteArray> wait_control_response(std::chrono::milliseconds timeout) {
        std::unique_lock<std::mutex> lock(ctl_m_);
        const bool ready = ctl_cv_.wait_for(
            lock, timeout, [this] { return ctl_resp_.has_value() || !run_.load(); });
        if (!ready || !run_.load()) return std::nullopt;
        auto resp = std::move(ctl_resp_);
        ctl_resp_.reset();
        return resp;
    }

    void clear_control_response() {
        std::lock_guard<std::mutex> lock(ctl_m_);
        ctl_resp_.reset();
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

    bool await_control_ok(uint8_t request, const char* what) {
        auto resp = wait_control_response(std::chrono::milliseconds(1500));
        if (!resp) {
            std::printf("[ble] no control response for %s\n", what);
            return false;
        }
        if (resp->size() < 3 || (*resp)[0] != 0x80) {
            std::printf("[ble] unexpected %s response (%zu bytes)\n", what, resp->size());
            return false;
        }
        const bool ok = (*resp)[1] == request && (*resp)[2] == 0x01;
        std::printf("[ble] %s: request=0x%02x result=0x%02x (%s)\n", what, (*resp)[1],
                    (*resp)[2], ok ? "success" : "failed");
        return ok;
    }

    bool request_control(Peripheral& trainer, const std::string& svc,
                         const std::string& chr) {
        clear_control_response();
        std::printf("[ble] requesting FTMS control\n");
        if (!write_control(trainer, svc, chr, ByteArray{0x00})) return false;
        if (!await_control_ok(0x00, "Request Control")) return false;
        has_control_.store(true);
        return true;
    }

    bool send_target_power(Peripheral& trainer, const std::string& svc,
                           const std::string& chr, int watts) {
        const int w = std::clamp(watts, 0, 2000);
        const ByteArray data{0x05, static_cast<uint8_t>(w & 0xFF),
                             static_cast<uint8_t>((w >> 8) & 0xFF)};
        clear_control_response();
        std::printf("[ble] set target power %d W\n", w);
        if (!write_control(trainer, svc, chr, data)) return false;
        return await_control_ok(0x05, "Set Target Power");
    }

    void apply_target(Peripheral& trainer, const std::string& svc,
                      const std::string& chr, int watts) {
        if (svc.empty() || chr.empty()) {
            std::printf("[ble] ERG ignored: trainer has no control point\n");
            return;
        }
        if (!has_control_.load() && !request_control(trainer, svc, chr)) {
            std::printf("[ble] ERG ignored: control not granted\n");
            return;
        }
        if (send_target_power(trainer, svc, chr, watts)) {
            target_w_.store(watts);
            erg_active_.store(watts > 0);
        }
    }

    void drain_command(Peripheral& trainer, const std::string& svc,
                       const std::string& chr) {
        int watts;
        {
            std::lock_guard<std::mutex> lock(cmd_m_);
            if (desired_w_ < 0) return;
            watts = desired_w_;
            desired_w_ = -1;
        }

        // Skip redundant writes when the trainer is already in that state.
        if (has_control_.load() && watts == target_w_.load() &&
            erg_active_.load() == (watts > 0)) {
            return;
        }
        apply_target(trainer, svc, chr, watts);
    }

    void reset_control_state() {
        has_control_.store(false);
        control_available_.store(false);
        erg_active_.store(false);
        target_w_.store(0);
        std::lock_guard<std::mutex> lock(cmd_m_);
        desired_w_ = -1;
    }

    static int8_t clamp_rssi(Peripheral& p) {
        try {
            const int16_t r = p.rssi();
            return static_cast<int8_t>(std::clamp<int>(r, -128, 127));
        } catch (const std::exception&) {
            return 0;
        }
    }

    // Scan, refresh the device cache, and resolve which trainer/HR to connect
    // to. Honors any overrides set by select(); otherwise auto-picks the best
    // trainer / first strap matching the CLI filters. Consumes the reconnect
    // and refresh flags.
    void scan_and_resolve(SimpleBLE::Adapter& adapter, Peripheral& trainer,
                          bool& have_trainer, Peripheral& strap, bool& have_strap) {
        std::printf("[ble] scanning for %d s...\n", cfg_.scan_ms / 1000);
        adapter.scan_for(cfg_.scan_ms);
        auto results = adapter.scan_get_results();

        std::string t_override, h_override;
        {
            std::lock_guard<std::mutex> lock(switch_m_);
            t_override = trainer_override_;
            h_override = hr_override_;
            reconnect_ = false;
            refresh_ = false;
        }

        std::vector<DeviceInfo> discovered;
        int best_score = 0;
        for (auto& p : results) {
            int score = 0;
            bool is_hr = false;
            try {
                for (auto& svc : p.services()) {
                    const std::string u = svc.uuid();
                    if (uuid_eq(u, "1826")) score = std::max(score, 3);
                    else if (uuid_eq(u, "1818")) score = std::max(score, 2);
                    else if (uuid_eq(u, "1816")) score = std::max(score, 1);
                    if (uuid_eq(u, "180d")) is_hr = true;
                }
            } catch (const std::exception&) {
                continue; // advertisement not available
            }

            if (score > 0 || is_hr) {
                DeviceInfo d;
                d.kind = is_hr ? DeviceKind::HeartRate : DeviceKind::Trainer;
                d.rssi = clamp_rssi(p);
                d.id = p.identifier();
                d.name = p.identifier();
                d.connected = false;
                discovered.push_back(d);
            }

            // Trainer: an explicit override selects by identifier; otherwise
            // auto-pick the highest-scoring trainer matching the CLI filter.
            if (score > 0) {
                if (!t_override.empty()) {
                    if (p.identifier() == t_override) {
                        trainer = p;
                        have_trainer = true;
                    }
                } else if (score > best_score && matches(p, cfg_.trainer_id)) {
                    trainer = p;
                    have_trainer = true;
                    best_score = score;
                }
            }

            // Heart-rate strap: override by identifier, else first match.
            if (is_hr && !have_strap) {
                if (!h_override.empty()) {
                    if (p.identifier() == h_override) {
                        strap = p;
                        have_strap = true;
                    }
                } else if (matches(p, cfg_.hr_id)) {
                    strap = p;
                    have_strap = true;
                }
            }
        }

        {
            std::lock_guard<std::mutex> lock(dev_m_);
            devices_ = std::move(discovered);
        }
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

                Peripheral trainer;
                Peripheral strap;
                bool have_trainer = false;
                bool have_strap = false;
                scan_and_resolve(adapter, trainer, have_trainer, strap, have_strap);

                if (!have_trainer) {
                    std::printf("[ble] no FTMS/CPS/CSC trainer found, retrying\n");
                    sleep_retry();
                    continue;
                }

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
                control_available_.store(!ctl_chr.empty());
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
                            }
                            {
                                std::lock_guard<std::mutex> lock(switch_m_);
                                active_hr_id_ = strap.identifier();
                            }
                            mark_connected(active_hr_id_, DeviceKind::HeartRate, true);
                        }
                    } catch (const std::exception& e) {
                        std::printf("[ble] HR connect failed: %s\n", e.what());
                    }
                }

                // Stay connected until the trainer drops, a switch/refresh is
                // requested, or the app shuts down — applying the latest desired
                // ERG target in the meantime.
                while (run_.load() && trainer.is_connected()) {
                    {
                        std::unique_lock<std::mutex> lock(cmd_m_);
                        cmd_cv_.wait_for(lock, std::chrono::milliseconds(100),
                                         [this] { return desired_w_ >= 0 || !run_.load(); });
                    }
                    drain_command(trainer, ftms_svc, ctl_chr);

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
                        Peripheral ignored1, ignored2;
                        bool ih1 = false, ih2 = false;
                        try {
                            scan_and_resolve(adapter, ignored1, ih1, ignored2, ih2);
                        } catch (const std::exception& e) {
                            std::printf("[ble] refresh scan failed: %s\n", e.what());
                        }
                        std::string cur_trainer, cur_hr;
                        {
                            std::lock_guard<std::mutex> lock(switch_m_);
                            cur_trainer = active_trainer_id_;
                            cur_hr = active_hr_id_;
                        }
                        if (!cur_trainer.empty()) mark_connected(cur_trainer, DeviceKind::Trainer, true);
                        if (!cur_hr.empty()) mark_connected(cur_hr, DeviceKind::HeartRate, true);
                    }
                }

                connected_.store(false);
                reset_control_state();
                {
                    std::string old_trainer, old_hr;
                    {
                        std::lock_guard<std::mutex> lock(switch_m_);
                        old_trainer = std::move(active_trainer_id_);
                        old_hr = std::move(active_hr_id_);
                    }
                    if (!old_trainer.empty()) mark_connected(old_trainer, DeviceKind::Trainer, false);
                    if (!old_hr.empty()) mark_connected(old_hr, DeviceKind::HeartRate, false);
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
                if (have_strap && strap.is_connected()) {
                    try {
                        strap.disconnect();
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

    bool have_crank_ = false;
    uint16_t last_crank_revs_ = 0;
    uint16_t last_crank_time_ = 0;

    // FTMS control point state. Targets come from the WebSocket thread and are
    // executed on the BLE worker; responses arrive on SimpleBLE's callback
    // thread and are handed back through ctl_cv_.
    std::mutex cmd_m_;
    std::condition_variable cmd_cv_;
    std::mutex ctl_m_;
    std::condition_variable ctl_cv_;
    std::optional<ByteArray> ctl_resp_;
    bool ctl_write_request_ = false;
    std::atomic<bool> control_available_{false};
    std::atomic<bool> has_control_{false};
    std::atomic<bool> erg_active_{false};
    std::atomic<int> target_w_{0};

    // Device discovery / switching state.
    mutable std::mutex dev_m_;
    std::vector<DeviceInfo> devices_;  // guarded by dev_m_
    std::mutex switch_m_;
    std::string trainer_override_;     // empty = auto-select
    std::string hr_override_;          // empty = auto-select
    bool reconnect_ = false;           // switch requested
    bool refresh_ = false;             // re-list devices requested
    std::string active_trainer_id_;    // guarded by switch_m_
    std::string active_hr_id_;         // guarded by switch_m_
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
