// CafeRide binary wire protocol (v2).
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).
#pragma once

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

#include "device_switcher.hpp"
#include "protocol_generated.hpp"
#include "workout.hpp"

namespace caferide {

// A named sensor exposed by a sensor source (id + human-readable name). The
// metric code ties the name to a METRIC_* value so the poller doesn't have to
// match strings; it is not part of the wire format.
struct SensorInfo {
    uint16_t    id;
    std::string name;
    uint8_t     metric;
};

// ---- Wire constants ------------------------------------------------------
// Message types, error codes, trainer modes/control states, device kinds,
// metrics and workout statuses come from protocol_generated.hpp, generated
// from protocol/spec.json. Edit the spec and run `npm run protocol:gen`.

// ---- Little-endian writers -------------------------------------------------
inline void put_u8(std::vector<uint8_t>& b, uint8_t v) {
    b.push_back(v);
}

inline void put_u16(std::vector<uint8_t>& b, uint16_t v) {
    b.push_back(static_cast<uint8_t>(v & 0xFF));
    b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
}

inline void put_i16(std::vector<uint8_t>& b, int16_t v) {
    put_u16(b, static_cast<uint16_t>(v));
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

// Build a complete TRAINER_STATE message.
// Payload: mode:u8 (0=off, 1=ERG, 2=SIM), target_w:i16, control:u8 (see
// TRAINER_CONTROL_* above), sim_grade_centi_pct:i16 (0 unless SIM).
inline std::vector<uint8_t> build_trainer_state(uint8_t mode, int16_t target_w,
                                                uint8_t control,
                                                int16_t sim_grade_centi_pct = 0) {
    std::vector<uint8_t> out;
    out.reserve(9);
    put_u8(out, MSG_TRAINER_STATE);
    put_u16(out, 6);
    put_u8(out, mode);
    put_u16(out, static_cast<uint16_t>(target_w));
    put_u8(out, control);
    put_u16(out, static_cast<uint16_t>(sim_grade_centi_pct));
    return out;
}

// Build a complete DEVICE_LIST message.
// Payload: count:u8, then per device: kind:u8, rssi:i8, connected:u8,
// id_len:u8, id:bytes, name_len:u8, name:bytes.
inline std::vector<uint8_t> build_device_list(const std::vector<DeviceInfo>& devices) {
    std::vector<uint8_t> out;
    out.reserve(3 + devices.size() * 40);

    put_u8(out, MSG_DEVICE_LIST);
    put_u16(out, 0); // placeholder for the payload length

    size_t payload_start = out.size();
    const size_t n = devices.size() > 255 ? 255 : devices.size();
    put_u8(out, static_cast<uint8_t>(n));
    for (size_t i = 0; i < n; ++i) {
        const auto& d = devices[i];
        put_u8(out, static_cast<uint8_t>(d.kind));
        out.push_back(static_cast<uint8_t>(d.rssi)); // i8 as raw byte
        put_u8(out, d.connected ? 1 : 0);
        const size_t id_len = d.id.size() > 255 ? 255 : d.id.size();
        put_u8(out, static_cast<uint8_t>(id_len));
        out.insert(out.end(), d.id.data(), d.id.data() + id_len);
        const size_t name_len = d.name.size() > 255 ? 255 : d.name.size();
        put_u8(out, static_cast<uint8_t>(name_len));
        out.insert(out.end(), d.name.data(), d.name.data() + name_len);
    }

    finish_frame(out, payload_start);
    return out;
}

// Build a complete WORKOUT_LIST message.
// Payload: count:u8, then per workout: id_len:id, name_len:name,
// step_count:u8, and per step: duration_s:u16, start_w:u16, end_w:u16,
// cadence:u8, mode:u8 (0 = ERG, 1 = SIM), start_grade_centi_pct:i16,
// end_grade_centi_pct:i16, label_len:u8, label:bytes. (Short strings carry a
// length byte.) Then an additive trailing classification block:
// meta_count:u8, per workout category:u8, difficulty:u8, description string.
// Older decoders stop after the step records and ignore the trailing block.
inline std::vector<uint8_t> build_workout_list(const std::vector<Workout>& workouts) {
    std::vector<uint8_t> out;
    out.reserve(3 + workouts.size() * 32);
    put_u8(out, MSG_WORKOUT_LIST);
    put_u16(out, 0); // placeholder payload length
    const size_t payload_start = out.size();

    auto put_str = [&](const std::string& s) {
        const size_t len = std::min<size_t>(s.size(), 255);
        put_u8(out, static_cast<uint8_t>(len));
        out.insert(out.end(), s.data(), s.data() + len);
    };

    const size_t count = std::min<size_t>(workouts.size(), 255);
    put_u8(out, static_cast<uint8_t>(count));
    for (size_t i = 0; i < count; ++i) {
        const auto& w = workouts[i];
        put_str(w.id);
        put_str(w.name);
        const size_t steps = std::min<size_t>(w.steps.size(), 255);
        put_u8(out, static_cast<uint8_t>(steps));
        for (size_t j = 0; j < steps; ++j) {
            const auto& st = w.steps[j];
            put_u16(out, static_cast<uint16_t>(std::clamp(st.duration_s, 0, 65535)));
            put_u16(out, static_cast<uint16_t>(std::clamp(st.start_power_w, 0, 65535)));
            put_u16(out, static_cast<uint16_t>(std::clamp(st.end_power_w, 0, 65535)));
            put_u8(out, static_cast<uint8_t>(std::clamp(st.target_cadence_rpm, 0, 255)));
            const uint8_t mode = static_cast<uint8_t>(st.mode);
            put_u8(out, mode == WORKOUT_STEP_MODE_SIM ? WORKOUT_STEP_MODE_SIM
                                                       : WORKOUT_STEP_MODE_ERG);
            put_i16(out, static_cast<int16_t>(std::clamp(
                             st.start_grade_centi_pct, kMinSimGradeCentiPct,
                             kMaxSimGradeCentiPct)));
            put_i16(out, static_cast<int16_t>(std::clamp(
                             st.end_grade_centi_pct, kMinSimGradeCentiPct,
                             kMaxSimGradeCentiPct)));
            put_str(st.label);
        }
    }

    // Trailing classification metadata for the same workouts (additive).
    put_u8(out, static_cast<uint8_t>(count));
    for (size_t i = 0; i < count; ++i) {
        const auto& w = workouts[i];
        const int cat = static_cast<int>(w.category);
        const int diff = static_cast<int>(w.difficulty);
        put_u8(out, is_valid_workout_category(cat)
                        ? static_cast<uint8_t>(cat)
                        : static_cast<uint8_t>(WORKOUT_CATEGORY_GENERAL));
        put_u8(out, is_valid_workout_difficulty(diff)
                        ? static_cast<uint8_t>(diff)
                        : static_cast<uint8_t>(WORKOUT_DIFFICULTY_MODERATE));
        put_str(w.description);
    }

    finish_frame(out, payload_start);
    return out;
}

// Build a complete WORKOUT_STATE message (progress snapshot for clients).
inline std::vector<uint8_t> build_workout_state(const WorkoutSnapshot& s) {
    std::vector<uint8_t> out;
    out.reserve(64);
    put_u8(out, MSG_WORKOUT_STATE);
    put_u16(out, 0);
    const size_t payload_start = out.size();

    auto put_str = [&](const std::string& v) {
        const size_t len = std::min<size_t>(v.size(), 255);
        put_u8(out, static_cast<uint8_t>(len));
        out.insert(out.end(), v.data(), v.data() + len);
    };

    put_u8(out, static_cast<uint8_t>(s.status));
    put_u8(out, static_cast<uint8_t>(s.pause_reason));
    put_str(s.workout_id);
    put_str(s.workout_name);
    put_u8(out, s.step_index);
    put_u8(out, s.step_count);
    put_str(s.step_label);
    put_u16(out, s.step_duration_s);
    put_u16(out, s.step_remaining_s);
    put_u16(out, s.target_power_w);
    put_u8(out, s.target_cadence_rpm);
    put_u32(out, s.total_elapsed_s);
    put_u32(out, s.workout_remaining_s);
    // v2 trailing fields (additive; older decoders ignore them): target mode
    // and the SIM grade target (0.01 % units; 0 for ERG steps).
    put_u8(out, static_cast<uint8_t>(s.target_mode));
    put_i16(out, s.target_grade_centi_pct);

    finish_frame(out, payload_start);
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
