// Bounds-checked little-endian reader + frame parser for the wire protocol.
//
// The frame builders in protocol.hpp encode [type:u8][len:u16][payload].
// ByteReader decodes payload fields without raw pointer arithmetic, and
// parse_frame validates the header (known type, declared length, exact frame
// length) before handing the payload span to Session handlers.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <optional>
#include <span>
#include <string>

#include "protocol_generated.hpp"

namespace caferide {

class ByteReader {
public:
    explicit ByteReader(std::span<const uint8_t> data) : data_(data) {}

    size_t position() const { return pos_; }
    size_t size() const { return data_.size(); }
    size_t remaining() const { return data_.size() - pos_; }
    bool at_end() const { return pos_ == data_.size(); }

    // Each read checks the full width before consuming any bytes; on failure
    // the reader does not advance and returns false.
    bool read_u8(uint8_t& out) {
        if (remaining() < 1) return false;
        out = data_[pos_++];
        return true;
    }

    bool read_i8(int8_t& out) {
        uint8_t raw = 0;
        if (!read_u8(raw)) return false;
        out = static_cast<int8_t>(raw);
        return true;
    }

    bool read_u16(uint16_t& out) {
        if (remaining() < 2) return false;
        out = static_cast<uint16_t>(data_[pos_]) |
              static_cast<uint16_t>(static_cast<uint16_t>(data_[pos_ + 1]) << 8);
        pos_ += 2;
        return true;
    }

    bool read_i16(int16_t& out) {
        uint16_t raw = 0;
        if (!read_u16(raw)) return false;
        out = static_cast<int16_t>(raw);
        return true;
    }

    bool read_u32(uint32_t& out) {
        if (remaining() < 4) return false;
        out = static_cast<uint32_t>(data_[pos_]) |
              (static_cast<uint32_t>(data_[pos_ + 1]) << 8) |
              (static_cast<uint32_t>(data_[pos_ + 2]) << 16) |
              (static_cast<uint32_t>(data_[pos_ + 3]) << 24);
        pos_ += 4;
        return true;
    }

    bool read_f32(float& out) {
        uint32_t bits = 0;
        if (!read_u32(bits)) return false;
        std::memcpy(&out, &bits, sizeof(out));
        return true;
    }

    // Borrowed byte view of the next n bytes.
    bool read_bytes(size_t n, std::span<const uint8_t>& out) {
        if (n > remaining()) return false;
        out = data_.subspan(pos_, n);
        pos_ += n;
        return true;
    }

    // Copy the next n bytes into a string.
    bool read_bytes(size_t n, std::string& out) {
        if (n > remaining()) return false;
        if (n == 0) {
            out.clear();
        } else {
            out.assign(reinterpret_cast<const char*>(data_.data() + pos_), n);
        }
        pos_ += n;
        return true;
    }

    // Read a u8 length-prefixed UTF-8 string: [len:u8][bytes:len].
    bool read_str8(std::string& out) {
        if (remaining() < 1) return false;
        const size_t n = data_[pos_];
        if (remaining() < 1 + n) return false;
        if (n == 0) {
            out.clear();
        } else {
            out.assign(reinterpret_cast<const char*>(data_.data() + pos_ + 1), n);
        }
        pos_ += 1 + n;
        return true;
    }

    bool skip(size_t n) {
        if (n > remaining()) return false;
        pos_ += n;
        return true;
    }

private:
    std::span<const uint8_t> data_;
    size_t pos_ = 0;
};

// One validated application frame: [type:u8][len:u16][payload:len].
struct FrameView {
    uint8_t type = 0;
    std::span<const uint8_t> payload;
};

inline bool is_known_message_type(uint8_t type) {
    switch (type) {
        case MSG_SENSOR_DATA:
        case MSG_SENSOR_LIST:
        case MSG_HEARTBEAT:
        case MSG_ERROR:
        case MSG_SET_TARGET_POWER:
        case MSG_TRAINER_STATE:
        case MSG_DEVICE_LIST:
        case MSG_SCAN:
        case MSG_SELECT_DEVICE:
        case MSG_SAVE_WORKOUT:
        case MSG_DELETE_WORKOUT:
        case MSG_START_WORKOUT:
        case MSG_STOP_WORKOUT:
        case MSG_SET_WORKOUT_PAUSED:
        case MSG_WORKOUT_LIST:
        case MSG_WORKOUT_STATE:
        case MSG_SET_TRAINER_SIM:
            return true;
        default:
            return false;
    }
}

// Validate header, known type, declared payload length and exact frame length.
inline std::optional<FrameView> parse_frame(std::span<const uint8_t> data) {
    if (data.size() < 3) return std::nullopt;
    const uint8_t type = data[0];
    if (!is_known_message_type(type)) return std::nullopt;
    const size_t declared =
        static_cast<size_t>(data[1]) | (static_cast<size_t>(data[2]) << 8);
    if (data.size() != 3 + declared) return std::nullopt;
    return FrameView{type, data.subspan(3, declared)};
}

} // namespace caferide
