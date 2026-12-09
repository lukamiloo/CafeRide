// Trainer control (ERG) abstraction.
//
// Split from SensorSource so the poller/protocol stay read-only for sources
// that cannot control resistance. Both the mock and the BLE source implement
// this; callers use dynamic_cast to discover support.
#pragma once

#include <cstdint>

namespace caferide {

class TrainerControl {
public:
    virtual ~TrainerControl() = default;

    // True once the FTMS control point has granted control.
    virtual bool has_control() const = 0;

    // True when the trainer exposes a writable control point at all. False for
    // read-only sources and trainers without ERG support, so the UI can tell
    // "not supported" apart from "still acquiring control".
    virtual bool control_available() const = 0;

    // True while ERG mode is active.
    virtual bool erg_active() const = 0;

    // Last requested target in watts (0 when off).
    virtual int target_power() const = 0;

    // Enter ERG at the given target (clamped by the implementation).
    // Returns false if the request could not be queued.
    virtual bool set_target_power(int watts) = 0;

    // Leave ERG / release control.
    virtual void release_control() = 0;
};

} // namespace caferide
