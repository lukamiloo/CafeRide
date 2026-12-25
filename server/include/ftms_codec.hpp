// Pure FTMS control-point command encoding.
//
// Byte builders and opcodes for the commands the BLE worker actually sends.
// No SimpleBLE or threading dependency, so it can be unit-tested without
// hardware.
#pragma once

#include <cstdint>
#include <vector>

namespace caferide::ble {

struct FtmsCommandCodec {
    static constexpr uint8_t kOpcodeRequestControl = 0x00;
    static constexpr uint8_t kOpcodeSetTargetPower = 0x05;
    static constexpr uint8_t kResponseOpcode = 0x80;
    static constexpr uint8_t kResultSuccess = 0x01;
    static constexpr int kMinTargetPowerW = 0;
    static constexpr int kMaxTargetPowerW = 2000;

    static int clamp_target_power(int watts);

    // Request Control (0x00).
    static std::vector<uint8_t> request_control();

    // Set Target Power (0x05), clamped to 0..2000 W, little-endian u16.
    static std::vector<uint8_t> set_target_power(int watts);
};

} // namespace caferide::ble
