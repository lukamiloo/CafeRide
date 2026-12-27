// SimpleBLE worker thread and per-slot connection state machine.
//
// Every physical sensor is an independent "slot" (trainer, HR, cadence) with
// its own connection, health debounce, reconnect schedule and parser/cache. A
// single worker thread owns all SimpleBLE calls and runs a non-blocking state
// machine:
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
// Notification callbacks only update the mutex-guarded SensorCache; the 10 Hz
// WebSocket poll loop reads it through latest() and never touches SimpleBLE.
#include "ble_worker.hpp"

#ifdef HAVE_SIMPLEBLE

#include "ftms_codec.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <optional>
#include <span>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace caferide {
namespace {

using Clock = std::chrono::steady_clock;
using SimpleBLE::ByteArray;
using SimpleBLE::Peripheral;

constexpr int kTrainer = 0;
constexpr int kHeartRate = 1;
constexpr int kCadence = 2;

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

} // namespace

BleWorker::BleWorker(const BleConfig& cfg, BleSelectionState& selection,
                     ble::SensorCache& cache, ble::DeviceRegistry& registry,
                     ble::ControlPoint& ctrl, std::atomic<bool>& trainer_connected,
                     std::atomic<bool>& cadence_sensor_connected)
    : cfg_(cfg),
      selection_(selection),
      cache_(cache),
      registry_(registry),
      ctrl_(ctrl),
      trainer_connected_(trainer_connected),
      cadence_sensor_connected_(cadence_sensor_connected) {}

BleWorker::~BleWorker() { stop(); }

bool BleWorker::start() {
    if (run_.exchange(true)) return true;
    thread_ = std::thread([this] { worker(); });
    return true;
}

void BleWorker::stop() {
    if (!run_.exchange(false)) return;
    ctrl_.interrupt();
    if (thread_.joinable()) thread_.join();
    trainer_connected_.store(false);
    cadence_sensor_connected_.store(false);
    ctrl_.reset();
}

// ---- FTMS control point ------------------------------------------------

bool BleWorker::write_control(Peripheral& trainer, const std::string& svc,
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

bool BleWorker::request_control(Peripheral& trainer, const std::string& svc,
                                const std::string& chr) {
    ctrl_.clear_response();
    std::printf("[ble] requesting FTMS control\n");
    const ByteArray data(ble::FtmsCommandCodec::request_control());
    if (!write_control(trainer, svc, chr, data)) return false;
    if (ctrl_.await_response(ble::FtmsCommandCodec::kOpcodeRequestControl) !=
        ble::ControlPoint::Result::Ok) {
        std::printf("[ble] Request Control failed\n");
        return false;
    }
    ctrl_.mark_control_granted();
    return true;
}

bool BleWorker::send_target_power(Peripheral& trainer, const std::string& svc,
                                  const std::string& chr, int watts) {
    const int w = ble::FtmsCommandCodec::clamp_target_power(watts);
    const ByteArray data(ble::FtmsCommandCodec::set_target_power(w));
    ctrl_.clear_response();
    std::printf("[ble] set target power %d W\n", w);
    if (!write_control(trainer, svc, chr, data)) return false;
    return ctrl_.await_response(ble::FtmsCommandCodec::kOpcodeSetTargetPower) ==
           ble::ControlPoint::Result::Ok;
}

bool BleWorker::send_simulation_params(Peripheral& trainer, const std::string& svc,
                                       const std::string& chr, int grade_centi_pct) {
    const int grade =
        ble::FtmsCommandCodec::clamp_sim_grade_centi_pct(grade_centi_pct);
    const ByteArray data(ble::FtmsCommandCodec::simulation_params(grade));
    ctrl_.clear_response();
    std::printf("[ble] set simulation grade %d (0.01%%)\n", grade);
    if (!write_control(trainer, svc, chr, data)) return false;
    const auto result =
        ctrl_.await_response(ble::FtmsCommandCodec::kOpcodeSetSimulationParams);
    if (result == ble::ControlPoint::Result::Ok) return true;
    if (result == ble::ControlPoint::Result::Rejected) {
        const uint8_t code = ctrl_.last_result_code();
        if (code == ble::FtmsCommandCodec::kResultOpNotSupported ||
            code == ble::FtmsCommandCodec::kResultInvalidParameter) {
            sim_unsupported_ = true;
            std::printf(
                "[ble] trainer rejected simulation parameters (result 0x%02x); "
                "disabling simulation writes for this connection\n",
                code);
        }
    }
    return false;
}

int8_t BleWorker::clamp_rssi(Peripheral& p) {
    try {
        const int16_t r = p.rssi();
        return static_cast<int8_t>(std::clamp<int>(r, -128, 127));
    } catch (const std::exception&) {
        return 0;
    }
}

BleWorker::ParsedAdvert BleWorker::classify(Peripheral& p) {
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

void BleWorker::disconnect_trainer_link() {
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
    if (!trainer_csc_chr_.empty()) {
        try {
            trainer.unsubscribe(trainer_csc_svc_, trainer_csc_chr_);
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
    trainer_csc_svc_.clear();
    trainer_csc_chr_.clear();
    trainer_ctl_chr_.clear();
    ctl_write_request_ = false;
    sim_unsupported_ = false;
    ctrl_.reset();
    trainer_connected_.store(false);
}

void BleWorker::disconnect_hr_link() {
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

void BleWorker::disconnect_cadence_link() {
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
void BleWorker::disconnect_slot(DeviceKind kind) {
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
    registry_.clear_active(kind);
    cache_.clear_for(kind);
    LinkState& link = links_[static_cast<int>(kind)];
    link.active = false;
    link.miss = 0;
    link.peripheral = Peripheral();
}

bool BleWorker::connect_trainer(Peripheral& candidate) {
    try {
        trainer_ftms_svc_.clear();
        trainer_bike_chr_.clear();
        trainer_cps_svc_.clear();
        trainer_cps_chr_.clear();
        trainer_csc_svc_.clear();
        trainer_csc_chr_.clear();
        trainer_ctl_chr_.clear();
        ctl_write_request_ = false;
        sim_unsupported_ = false;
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
                } else if (uuid_eq(su, "1816")) {
                    trainer_csc_svc_ = su;
                    for (auto& ch : svc.characteristics()) {
                        if (uuid_eq(ch.uuid(), "2a5b")) trainer_csc_chr_ = ch.uuid();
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
                auto cb = [&ctrl = ctrl_](ByteArray payload) {
                    ctrl.on_indication(to_span(payload));
                };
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

        bool has_ftms_data = false;
        bool has_data = false;
        if (!trainer_bike_chr_.empty()) {
            try {
                candidate.notify(
                    trainer_ftms_svc_, trainer_bike_chr_,
                    [&cache = cache_](ByteArray payload) {
                        cache.on_bike(to_span(payload), Clock::now());
                    });
                std::printf("[ble] subscribed to FTMS Indoor Bike Data\n");
                has_ftms_data = true;
                has_data = true;
            } catch (const std::exception& e) {
                std::printf("[ble] FTMS subscribe failed: %s\n", e.what());
            }
        }
        // Keep CPS cadence available as the trainer's fallback even when FTMS
        // data is present; only let CPS own power when FTMS data is absent.
        if (!trainer_cps_chr_.empty()) {
            try {
                if (has_ftms_data) {
                    candidate.notify(
                        trainer_cps_svc_, trainer_cps_chr_,
                        [&cache = cache_](ByteArray payload) {
                            cache.on_trainer_cps_cadence(to_span(payload), Clock::now());
                        });
                } else {
                    candidate.notify(
                        trainer_cps_svc_, trainer_cps_chr_,
                        [&cache = cache_](ByteArray payload) {
                            cache.on_cps(to_span(payload), Clock::now());
                        });
                }
                std::printf("[ble] subscribed to Cycling Power Measurement\n");
                has_data = true;
            } catch (const std::exception& e) {
                std::printf("[ble] CPS subscribe failed: %s\n", e.what());
            }
        }
        // Some trainers expose cadence through their own CSC service; parse it
        // into the trainer fallback cache, never the dedicated cadence cache.
        if (!trainer_csc_chr_.empty()) {
            try {
                candidate.notify(
                    trainer_csc_svc_, trainer_csc_chr_,
                    [&cache = cache_](ByteArray payload) {
                        cache.on_trainer_csc(to_span(payload), Clock::now());
                    });
                std::printf("[ble] subscribed to trainer CSC Measurement\n");
                has_data = true;
            } catch (const std::exception& e) {
                std::printf("[ble] trainer CSC subscribe failed: %s\n", e.what());
            }
        }
        if (!has_data) {
            std::printf("[ble] trainer has no usable data characteristic\n");
        }

        trainer_connected_.store(true);
        registry_.set_active(DeviceKind::Trainer, candidate.identifier());
        return true;
    } catch (const std::exception& e) {
        std::printf("[ble] trainer connect failed: %s\n", e.what());
        disconnect_trainer_link();
        return false;
    }
}

bool BleWorker::connect_hr(Peripheral& candidate) {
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
                         [&cache = cache_](ByteArray payload) {
                             cache.on_hr(to_span(payload), Clock::now());
                         });
        registry_.set_active(DeviceKind::HeartRate, candidate.identifier());
        std::printf("[ble] subscribed to Heart Rate Measurement\n");
        return true;
    } catch (const std::exception& e) {
        std::printf("[ble] HR connect failed: %s\n", e.what());
        disconnect_hr_link();
        return false;
    }
}

bool BleWorker::connect_cadence(Peripheral& candidate) {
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
                         [&cache = cache_](ByteArray payload) {
                             cache.on_csc(to_span(payload), Clock::now());
                         });
        cadence_sensor_connected_.store(true);
        registry_.set_active(DeviceKind::Cadence, candidate.identifier());
        std::printf("[ble] subscribed to CSC Measurement\n");
        return true;
    } catch (const std::exception& e) {
        std::printf("[ble] cadence connect failed: %s\n", e.what());
        disconnect_cadence_link();
        return false;
    }
}

bool BleWorker::connect_slot(DeviceKind kind, Peripheral candidate) {
    LinkState& link = links_[static_cast<int>(kind)];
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

bool BleWorker::start_scan(SimpleBLE::Adapter& adapter, Clock::time_point now) {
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
std::array<std::optional<Peripheral>, 3> BleWorker::process_scan_results(
    std::vector<Peripheral>& results) {
    std::string trainer_override, hr_override, cadence_override;
    {
        std::lock_guard<std::mutex> lock(selection_.m);
        trainer_override = selection_.overrides[kTrainer];
        hr_override = selection_.overrides[kHeartRate];
        cadence_override = selection_.overrides[kCadence];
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
    registry_.merge_scan_results(discovered);
    return candidates;
}

void BleWorker::finish_scan(SimpleBLE::Adapter& adapter, Clock::time_point now) {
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

void BleWorker::handle_link_health(Clock::time_point now) {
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

void BleWorker::handle_selection_changes(Clock::time_point now, const uint32_t gens[3],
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

void BleWorker::apply_trainer_targets() {
    ble::ControlPoint::DesiredCommand cmd;
    if (!ctrl_.take_desired(cmd)) return;

    // Skip writes that would not change the confirmed trainer state. Compare
    // the full desired command (mode + value), so leaving SIM for OFF still
    // sends 0x05 00 00 even though the wattage is already 0.
    const bool redundant = ctrl_.has_control() && [&] {
        using Mode = ble::ControlPoint::DesiredMode;
        switch (cmd.mode) {
            case Mode::Erg:
                return ctrl_.erg_active() && !ctrl_.sim_active() &&
                       cmd.watts == ctrl_.target_w();
            case Mode::Off:
                return !ctrl_.erg_active() && !ctrl_.sim_active() &&
                       ctrl_.target_w() == 0;
            case Mode::Sim:
                return ctrl_.sim_active() && !ctrl_.erg_active() &&
                       cmd.grade_centi_pct == ctrl_.sim_grade_centi_pct();
        }
        return false;
    }();
    if (redundant) return;

    Peripheral& trainer = links_[kTrainer].peripheral;
    if (trainer_ftms_svc_.empty() || trainer_ctl_chr_.empty()) {
        std::printf("[ble] ERG ignored: trainer has no control point\n");
        return;
    }

    if (cmd.mode == ble::ControlPoint::DesiredMode::Sim) {
        if (sim_unsupported_) {
            // Simulation was rejected for this connection. If we are stepping
            // here from ERG, release the stale target instead of holding it.
            if (ctrl_.has_control() && (ctrl_.erg_active() || ctrl_.target_w() > 0)) {
                if (send_target_power(trainer, trainer_ftms_svc_, trainer_ctl_chr_, 0)) {
                    ctrl_.apply_target(0);
                }
            }
            return; // rejected once; don't retry every tick
        }
        if (!ctrl_.has_control() &&
            !request_control(trainer, trainer_ftms_svc_, trainer_ctl_chr_)) {
            std::printf("[ble] simulation ignored: control not granted\n");
            return;
        }
        if (send_simulation_params(trainer, trainer_ftms_svc_, trainer_ctl_chr_,
                                   cmd.grade_centi_pct)) {
            ctrl_.apply_simulation(cmd.grade_centi_pct);
        }
        return;
    }

    // Off / Erg: existing Set Target Power path. Off always writes 0 W so a
    // prior SIM or ERG state is released instead of leaving a lingering brake.
    const int watts =
        cmd.mode == ble::ControlPoint::DesiredMode::Erg ? cmd.watts : 0;
    if (!ctrl_.has_control() &&
        !request_control(trainer, trainer_ftms_svc_, trainer_ctl_chr_)) {
        std::printf("[ble] ERG ignored: control not granted\n");
        return;
    }
    if (send_target_power(trainer, trainer_ftms_svc_, trainer_ctl_chr_, watts)) {
        ctrl_.apply_target(watts);
    }
}

void BleWorker::begin_session() {
    const auto now = Clock::now();
    std::string overrides[3];
    uint32_t gens[3];
    {
        std::lock_guard<std::mutex> lock(selection_.m);
        for (int i = 0; i < 3; ++i) {
            overrides[i] = selection_.overrides[i];
            gens[i] = selection_.select_gens[i];
        }
        scan_seen_ = selection_.scan_gen;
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
    sim_unsupported_ = false;
    ctrl_.reset();
}

void BleWorker::cleanup_session(SimpleBLE::Adapter* adapter) {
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
    sim_unsupported_ = false;
    ctrl_.reset();
}

void BleWorker::step_session(SimpleBLE::Adapter& adapter) {
    const auto now = Clock::now();

    // 1. Link health (each slot independently, debounced).
    handle_link_health(now);

    // 2. Apply per-slot selection changes.
    uint32_t gens[3];
    uint32_t scan_gen = 0;
    std::string overrides[3];
    {
        std::lock_guard<std::mutex> lock(selection_.m);
        for (int i = 0; i < 3; ++i) {
            gens[i] = selection_.select_gens[i];
            overrides[i] = selection_.overrides[i];
        }
        scan_gen = selection_.scan_gen;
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

    // 4. Trainer control writes (only depend on the trainer slot).
    if (links_[kTrainer].active) apply_trainer_targets();
}

void BleWorker::sleep_retry() {
    for (int i = 0; i < 20 && run_.load(); ++i) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
}

void BleWorker::worker() {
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
    cadence_sensor_connected_.store(false);
}

} // namespace caferide

#endif // HAVE_SIMPLEBLE
