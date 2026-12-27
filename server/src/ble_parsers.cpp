#include "ble_parsers.hpp"

namespace caferide::ble {
namespace {

uint16_t le16(std::span<const uint8_t> b, size_t off) {
    return static_cast<uint16_t>(b[off]) | (static_cast<uint16_t>(b[off + 1]) << 8);
}

int16_t le16s(std::span<const uint8_t> b, size_t off) {
    return static_cast<int16_t>(le16(b, off));
}

} // namespace

std::optional<IndoorBikeData> parse_indoor_bike(std::span<const uint8_t> b) {
    if (b.size() < 2) return std::nullopt;

    const uint16_t flags = le16(b, 0);
    size_t off = 2;
    auto need = [&](size_t n) { return off + n <= b.size(); };

    IndoorBikeData s;

    if (!(flags & 0x0001)) { // instantaneous speed present
        if (!need(2)) return std::nullopt;
        s.speed_mps = float(le16(b, off)) * 0.01f / 3.6f; // 0.01 km/h -> m/s
        off += 2;
    }
    if (flags & 0x0002) { // average speed
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0004) { // instantaneous cadence
        if (!need(2)) return std::nullopt;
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

std::optional<CyclingPowerData> parse_cycling_power(std::span<const uint8_t> b) {
    if (b.size() < 4) return std::nullopt;
    const uint16_t flags = le16(b, 0);
    size_t off = 2;

    CyclingPowerData d;
    d.power_w = float(le16s(b, off));
    off += 2;

    if (flags & 0x0001) off += 1; // pedal power balance
    if (flags & 0x0004) off += 2; // accumulated torque
    if (flags & 0x0010) off += 6; // wheel revolution data
    if (flags & 0x0020) {         // crank revolution data
        if (off + 4 > b.size()) return std::nullopt;
        d.crank_revs = le16(b, off);
        d.crank_time1024 = le16(b, off + 2);
    }
    return d;
}

std::optional<float> parse_heart_rate(std::span<const uint8_t> b) {
    if (b.size() < 2) return std::nullopt;
    const uint8_t flags = b[0];

    float bpm = 0.f;
    if (flags & 0x01) {
        if (b.size() < 3) return std::nullopt;
        bpm = float(le16(b, 1));
    } else {
        bpm = float(b[1]);
    }
    if (bpm <= 0.f) return std::nullopt;
    return bpm;
}

std::optional<CscData> parse_csc(std::span<const uint8_t> b) {
    if (b.size() < 1) return std::nullopt;
    const uint8_t flags = b[0];
    size_t off = 1;

    CscData d;
    if (flags & 0x01) { // wheel revolution data: u32 revs + u16 event time
        if (off + 6 > b.size()) return std::nullopt;
        off += 6;
    }
    if (flags & 0x02) { // crank revolution data: u16 revs + u16 event time
        if (off + 4 > b.size()) return std::nullopt;
        d.crank_revs = le16(b, off);
        d.crank_time1024 = le16(b, off + 2);
    }
    return d;
}

std::optional<float> CrankCadence::update(uint16_t revs, uint16_t time1024) {
    std::optional<float> rpm;
    if (have_) {
        const uint16_t drev = static_cast<uint16_t>(revs - last_revs_);
        const uint16_t dt = static_cast<uint16_t>(time1024 - last_time_);
        if (dt > 0 && dt < 4096) { // ignore gaps longer than ~4 s
            const double r = (double(drev) / (double(dt) / 1024.0)) * 60.0;
            if (r >= 0.0 && r < 250.0) rpm = float(r);
        }
    }
    last_revs_ = revs;
    last_time_ = time1024;
    have_ = true;
    return rpm;
}

void CrankCadence::reset() {
    have_ = false;
    last_revs_ = 0;
    last_time_ = 0;
}

} // namespace caferide::ble
