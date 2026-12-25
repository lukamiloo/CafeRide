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
    static constexpr uint8_t kOpcodeSetSimulationParams = 0x11;
    static constexpr uint8_t kResponseOpcode = 0x80;
    static constexpr uint8_t kResultSuccess = 0x01;
    static constexpr uint8_t kResultOpNotSupported = 0x02;
    static constexpr uint8_t kResultInvalidParameter = 0x03;
    static constexpr int kMinTargetPowerW = 0;
    static constexpr int kMaxTargetPowerW = 2000;
    static constexpr int kMinSimGradeCentiPct = -2000;
    static constexpr int kMaxSimGradeCentiPct = 2000;
    // Fixed concrete terrain constants for Set Indoor Bike Simulation
    // Parameters (0x11): wind 0.000 m/s, Crr 0.005 (encoded 50), Cw 0.21
    // kg/m (encoded 21). Only grade is dynamic.
    static constexpr int kSimWindMsTimes1000 = 0;
    static constexpr uint8_t kSimCrrTimes10000 = 50;
    static constexpr uint8_t kSimCwTimes100 = 21;

    static int clamp_target_power(int watts);
    static int clamp_sim_grade_centi_pct(int grade_centi_pct);

    // Request Control (0x00).
    static std::vector<uint8_t> request_control();

    // Set Target Power (0x05), clamped to 0..2000 W, little-endian u16.
    static std::vector<uint8_t> set_target_power(int watts);

    // Set Indoor Bike Simulation Parameters (0x11):
    // [0x11][wind_ms*1000:i16 LE][grade_pct*100:i16 LE][crr*10000:u8][cw*100:u8]
    // Returns 7 bytes; grade is clamped to -2000..+2000 (±20 %).
    static std::vector<uint8_t> simulation_params(int grade_centi_pct);
};

} // namespace caferide::ble
