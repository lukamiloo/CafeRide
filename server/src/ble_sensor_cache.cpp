#include "ble_sensor_cache.hpp"

#include "protocol.hpp"

#include <chrono>
#include <mutex>
#include <optional>

namespace caferide::ble {
namespace {

using Clock = std::chrono::steady_clock;

uint32_t to_ms(Clock::time_point tp) {
    return uint32_t(
        std::chrono::duration_cast<std::chrono::milliseconds>(tp.time_since_epoch()).count());
}

} // namespace

void SensorCache::on_bike(std::span<const uint8_t> bytes, Clock::time_point now) {
    auto s = ble::parse_indoor_bike(bytes);
    if (!s) return;

    const uint32_t ts = to_ms(now);
    std::lock_guard<std::mutex> lock(cache_m_);
    if (s->power_w) store_sample(cache_.trainer_power, *s->power_w, ts);
    // Always keep the trainer's built-in cadence current: it is used as
    // the fallback whenever no dedicated cadence sensor is connected.
    if (s->cadence_rpm) {
        store_sample(cache_.trainer_ftms_cadence, *s->cadence_rpm, ts);
        if (*s->cadence_rpm > 0.f) trainer_ftms_cadence_seen_ = true;
    }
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

void SensorCache::handle_trainer_cps(std::span<const uint8_t> bytes,
                                     Clock::time_point now, bool store_power) {
    auto s = ble::parse_cycling_power(bytes);
    if (!s) return;
    const uint32_t ts = to_ms(now);
    std::optional<float> rpm;
    if (s->crank_revs && s->crank_time1024) {
        rpm = crank_.update(*s->crank_revs, *s->crank_time1024);
    }
    std::lock_guard<std::mutex> lock(cache_m_);
    if (store_power) store_sample(cache_.trainer_power, s->power_w, ts);
    if (rpm) store_sample(cache_.trainer_aux_cadence, *rpm, ts);
}

void SensorCache::on_cps(std::span<const uint8_t> bytes, Clock::time_point now) {
    handle_trainer_cps(bytes, now, true);
}

void SensorCache::on_trainer_cps_cadence(std::span<const uint8_t> bytes,
                                         Clock::time_point now) {
    handle_trainer_cps(bytes, now, false);
}

void SensorCache::on_hr(std::span<const uint8_t> bytes, Clock::time_point now) {
    auto bpm = ble::parse_heart_rate(bytes);
    if (!bpm) return;
    std::lock_guard<std::mutex> lock(cache_m_);
    store_sample(cache_.heart_rate, *bpm, to_ms(now));
}

// Cycling Speed and Cadence (0x2A5B) from the trainer's built-in CSC service.
void SensorCache::on_trainer_csc(std::span<const uint8_t> bytes,
                                 Clock::time_point now) {
    auto s = ble::parse_csc(bytes);
    if (!s) return;
    if (!s->crank_revs || !s->crank_time1024) return;
    auto rpm = trainer_csc_crank_.update(*s->crank_revs, *s->crank_time1024);
    if (!rpm) return;
    std::lock_guard<std::mutex> lock(cache_m_);
    store_sample(cache_.trainer_aux_cadence, *rpm, to_ms(now));
}

// Cycling Speed and Cadence (0x2A5B) from a dedicated cadence sensor.
void SensorCache::on_csc(std::span<const uint8_t> bytes, Clock::time_point now) {
    auto s = ble::parse_csc(bytes);
    if (!s) return;
    if (!s->crank_revs || !s->crank_time1024) return;
    auto rpm = cadence_crank_.update(*s->crank_revs, *s->crank_time1024);
    if (!rpm) return;
    std::lock_guard<std::mutex> lock(cache_m_);
    store_sample(cache_.external_cadence, *rpm, to_ms(now));
}

bool SensorCache::latest(uint8_t metric, const std::atomic<bool>& trainer_connected,
                         const std::atomic<bool>& cadence_sensor_connected,
                         float& value_out, uint32_t& timestamp_ms_out) {
    const bool trainer_up = trainer_connected.load();
    const bool dedicated_cadence_up = cadence_sensor_connected.load();
    // A dedicated cadence sensor is an independent companion slot: it keeps
    // owning cadence even if the trainer link drops. All other metrics are
    // trainer-sourced and still require the trainer link.
    if (metric == METRIC_CADENCE) {
        if (!dedicated_cadence_up && !trainer_up) return false;
    } else if (!trainer_up) {
        return false;
    }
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
            // automatic fallback only while no cadence sensor is connected.
            if (dedicated_cadence_up) {
                sample = &cache_.external_cadence;
            } else if (trainer_ftms_cadence_seen_ && cache_.trainer_ftms_cadence) {
                sample = &cache_.trainer_ftms_cadence;
            } else if (cache_.trainer_aux_cadence) {
                sample = &cache_.trainer_aux_cadence;
            } else {
                sample = &cache_.trainer_ftms_cadence;
            }
            break;
        default:
            return false;
    }
    if (!sample || !*sample) return false;
    value_out = (*sample)->value;
    timestamp_ms_out = (*sample)->ts;
    return true;
}

void SensorCache::clear_for(DeviceKind kind) {
    std::lock_guard<std::mutex> lock(cache_m_);
    switch (kind) {
        case DeviceKind::Trainer:
            cache_.trainer_power.reset();
            cache_.trainer_ftms_cadence.reset();
            cache_.trainer_aux_cadence.reset();
            cache_.trainer_speed.reset();
            cache_.trainer_distance.reset();
            last_speed_tp_.reset();
            trainer_ftms_cadence_seen_ = false;
            crank_.reset();
            trainer_csc_crank_.reset();
            break;
        case DeviceKind::HeartRate:
            cache_.heart_rate.reset();
            break;
        case DeviceKind::Cadence:
            cache_.external_cadence.reset();
            cadence_crank_.reset();
            break;
    }
}

} // namespace caferide::ble
