#include "ftms_codec.hpp"

#include <algorithm>

namespace caferide::ble {

int FtmsCommandCodec::clamp_target_power(int watts) {
    return std::clamp(watts, kMinTargetPowerW, kMaxTargetPowerW);
}

std::vector<uint8_t> FtmsCommandCodec::request_control() {
    return {kOpcodeRequestControl};
}

std::vector<uint8_t> FtmsCommandCodec::set_target_power(int watts) {
    const int w = clamp_target_power(watts);
    return {kOpcodeSetTargetPower, static_cast<uint8_t>(w & 0xFF),
            static_cast<uint8_t>((w >> 8) & 0xFF)};
}

} // namespace caferide::ble
