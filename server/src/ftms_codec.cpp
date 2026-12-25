#include "ftms_codec.hpp"

#include <algorithm>

namespace caferide::ble {

int FtmsCommandCodec::clamp_target_power(int watts) {
    return std::clamp(watts, kMinTargetPowerW, kMaxTargetPowerW);
}

int FtmsCommandCodec::clamp_sim_grade_centi_pct(int grade_centi_pct) {
    return std::clamp(grade_centi_pct, kMinSimGradeCentiPct, kMaxSimGradeCentiPct);
}

std::vector<uint8_t> FtmsCommandCodec::request_control() {
    return {kOpcodeRequestControl};
}

std::vector<uint8_t> FtmsCommandCodec::set_target_power(int watts) {
    const int w = clamp_target_power(watts);
    return {kOpcodeSetTargetPower, static_cast<uint8_t>(w & 0xFF),
            static_cast<uint8_t>((w >> 8) & 0xFF)};
}

std::vector<uint8_t> FtmsCommandCodec::simulation_params(int grade_centi_pct) {
    const uint16_t wind = static_cast<uint16_t>(kSimWindMsTimes1000);
    const uint16_t grade =
        static_cast<uint16_t>(clamp_sim_grade_centi_pct(grade_centi_pct));
    return {kOpcodeSetSimulationParams,
            static_cast<uint8_t>(wind & 0xFF),
            static_cast<uint8_t>((wind >> 8) & 0xFF),
            static_cast<uint8_t>(grade & 0xFF),
            static_cast<uint8_t>((grade >> 8) & 0xFF),
            kSimCrrTimes10000,
            kSimCwTimes100};
}

} // namespace caferide::ble
