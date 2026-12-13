// Real BLE sensor source (SimpleBLE), selected at build time.
//
// The header deliberately exposes only a factory: the SimpleBLE/threading
// implementation stays in the .cpp so the rest of the backend never needs to
// know whether it was built with BLE support.
#pragma once

#include "sensors.hpp"

#include <memory>
#include <string>

namespace caferide {

struct BleConfig {
    // Case-insensitive substring of the SimpleBLE identifier or address.
    // Empty means "auto-select the first FTMS trainer" / "first HR strap" /
    // "first cadence sensor".
    std::string trainer_id;
    std::string hr_id;
    std::string cadence_id;
    int scan_ms = 5000;
};

// True when this binary was compiled with SimpleBLE support.
bool ble_available();

// Returns nullptr when CafeRide was built without SimpleBLE.
std::unique_ptr<SensorSource> make_ble_source(const BleConfig& config);

} // namespace caferide
