// FTMS control-point protocol state.
//
// Owns the target queue (last-write-wins), the control flags, and the response
// handshake queue. It is transport-agnostic: the BLE source performs the actual
// writes and feeds indication payloads back through on_indication().
#pragma once

#include <condition_variable>
#include <cstdint>
#include <mutex>
#include <optional>
#include <span>
#include <vector>

namespace caferide::ble {

class ControlPoint {
public:
    enum class Result { Ok, NoResponse, Unexpected, Rejected };

    // ---- State queries (any thread) ---------------------------------------
    bool available() const;
    bool has_control() const;
    bool erg_active() const;
    int target_w() const;

    // ---- Desired-target queue (WebSocket thread writes, worker reads) -----
    void post_target(int watts);   // last-write-wins
    void release();                // post target 0 (ERG off)
    bool take_desired(int& watts_out); // false when nothing pending

    // ---- Response handshake (worker + callback threads) -------------------
    void set_available(bool available);
    void clear_response();                     // before each write
    void on_indication(std::span<const uint8_t> payload);
    Result await_response(uint8_t opcode, int timeout_ms = 1500);

    // Wake a blocked await_response() immediately (called on source shutdown).
    void interrupt();

    // ---- State transitions (worker thread) --------------------------------
    void mark_control_granted();
    void apply_target(int watts);   // record a successful Set Target Power
    void reset();                   // disconnect: drop control + target

private:
    mutable std::mutex m_;
    std::condition_variable cv_;
    std::optional<std::vector<uint8_t>> response_;
    bool interrupted_ = false;

    bool available_ = false;
    bool has_control_ = false;
    bool erg_active_ = false;
    int target_w_ = 0;
    int desired_w_ = -1;   // -1 = nothing pending
};

} // namespace caferide::ble
