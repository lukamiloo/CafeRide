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

    // True while FTMS simulation mode is active.
    virtual bool sim_active() const = 0;

    // Last requested simulated grade in 0.01 % units (0 when off).
    virtual int sim_grade_centi_pct() const = 0;

    // Enter simulation mode at the given grade in 0.01 % units, clamped to
    // [-2000, +2000] (±20 %) by the implementation.
    // Returns false if the request could not be queued.
    virtual bool set_simulation(int grade_centi_pct) = 0;

    // Leave ERG / simulation and release control.
    virtual void release_control() = 0;
};

} // namespace caferide
