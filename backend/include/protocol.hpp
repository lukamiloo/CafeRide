// CafeRide binary wire protocol (v1).
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).
#pragma once

#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace caferide {

// A named sensor exposed by a sensor source (id + human-readable name).
struct SensorInfo {
    uint16_t    id;
    std::string name;
};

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

// ---- Error codes (ERROR message) ------------------------------------------
enum : uint16_t {
    ERR_SENSOR_DISCONNECTED = 1,
    ERR_UNKNOWN_METRIC      = 2,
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

// Backfill the 16-bit payload length at offset 1 of a frame.
inline void finish_frame(std::vector<uint8_t>& frame, size_t payload_start) {
    size_t payload_len = frame.size() - payload_start;
    frame[1] = static_cast<uint8_t>(payload_len & 0xFF);
    frame[2] = static_cast<uint8_t>((payload_len >> 8) & 0xFF);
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

    finish_frame(out, payload_start);
    return out;
}

// Build a complete SENSOR_LIST message.
// Payload: repeated [sensor_id:u16][name_len:u8][name: UTF-8 bytes].
inline std::vector<uint8_t> build_sensor_list(const std::vector<SensorInfo>& sensors) {
    std::vector<uint8_t> out;
    out.reserve(3 + sensors.size() * 12);

    put_u8(out, MSG_SENSOR_LIST);
    put_u16(out, 0); // placeholder for the payload length

    size_t payload_start = out.size();
    for (const auto& s : sensors) {
        put_u16(out, s.id);
        size_t name_len = s.name.size() > 255 ? 255 : s.name.size();
        put_u8(out, static_cast<uint8_t>(name_len));
        out.insert(out.end(), s.name.data(), s.name.data() + name_len);
    }

    finish_frame(out, payload_start);
    return out;
}

// Build a complete HEARTBEAT message. Payload: uptime_s:u32.
inline std::vector<uint8_t> build_heartbeat(uint32_t uptime_s) {
    std::vector<uint8_t> out;
    out.reserve(7);
    put_u8(out, MSG_HEARTBEAT);
    put_u16(out, 4);
    put_u32(out, uptime_s);
    return out;
}

// Build a complete ERROR message.
// Payload: code:u16, msg_len:u16, message: UTF-8 bytes.
inline std::vector<uint8_t> build_error(uint16_t code, const std::string& message) {
    size_t msg_len = message.size() > 65535 ? 65535 : message.size();

    std::vector<uint8_t> out;
    out.reserve(3 + 4 + msg_len);

    put_u8(out, MSG_ERROR);
    put_u16(out, 0); // placeholder for the payload length

    size_t payload_start = out.size();
    put_u16(out, code);
    put_u16(out, static_cast<uint16_t>(msg_len));
    out.insert(out.end(), message.data(), message.data() + msg_len);

    finish_frame(out, payload_start);
    return out;
}

} // namespace caferide
