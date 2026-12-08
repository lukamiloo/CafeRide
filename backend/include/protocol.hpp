// CafeRide binary wire protocol (v1).
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).
#pragma once

#include <cstdint>
#include <cstring>
#include <vector>

namespace caferide {

// ---- Message types -------------------------------------------------------
enum : uint8_t {
    MSG_SENSOR_DATA = 0x01,
    MSG_SENSOR_LIST = 0x02,
    MSG_HEARTBEAT  = 0x03,
    MSG_ERROR      = 0x04,
};

// ---- Metric codes ---------------------------------------------------------
enum : uint8_t {
    METRIC_POWER     = 0,
    METRIC_HEART_RATE = 1,
    METRIC_CADENCE   = 2,
    METRIC_SPEED     = 3,
    METRIC_DISTANCE  = 4,
    METRIC_ENERGY    = 5,
};

// ---- Little-endian writers -------------------------------------------------
inline void put_u8(std::vector<uint8_t>& b, uint8_t v) {
    b.push_back(v);
}

inline void put_u16(std::vector<uint8_t>& b, uint16_t v) {
    b.push_back(static_cast<uint8_t>(v & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
}

inline void put_u32(std::vector<uint8_t>& b, uint32_t v) {
    b.push_back(static_cast<uint8_t>(v & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 16) & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 24) & 0xFF));
}

inline void put_f32(std::vector<uint8_t>& b, float v) {
    uint32_t bits;
    std::memcpy(&bits, &v, 4);
    put_u32(b, bits);
}

// ---- Frame builder ---------------------------------------------------------
// A single sensor sample record: [sensor_id:u16][metric:u8][value:f32][timestamp:u32]
struct SensorSample {
    uint16_t sensor_id;
    uint8_t  metric;
    float    value;
    uint32_t timestamp_ms;
};

// Build a complete SENSOR_DATA message (type + len + payload) ready to send.
inline std::vector<uint8_t> build_sensor_data(const std::vector<SensorSample>& samples) {
    std::vector<uint8_t> out;
    out.reserve(3 + samples.size() * 11);

    // Reserve header bytes so we can fill the length later.
    put_u8(out, MSG_SENSOR_DATA);
    put_u16(out, 0); // placeholder for the payload length

    size_t payload_start = out.size();
    for (const auto& s : samples) {
        put_u16(out, s.sensor_id);
        put_u8(out, s.metric);
        put_f32(out, s.value);
        put_u32(out, s.timestamp_ms);
    }

    size_t payload_len = out.size() - payload_start;
    // Backfill the 16-bit length at offset 1.
    out[1] = static_cast<uint8_t>(payload_len & 0xFF);
    out[2] = static_cast<uint8_t>((payload_len >> 8) & 0xFF);
    return out;
}

} // namespace caferide