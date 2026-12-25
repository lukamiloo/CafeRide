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
    enum class DesiredMode : uint8_t { Off, Erg, Sim };

    // Last-write-wins desired control request. `Off` posts target power 0
    // (0x05 00 00) so moving out of SIM/ERG never leaves a stale brake.
    struct DesiredCommand {
        DesiredMode mode = DesiredMode::Off;
        int watts = 0;
        int grade_centi_pct = 0;
    };

    // ---- State queries (any thread) ---------------------------------------
    bool available() const;
    bool has_control() const;
    bool erg_active() const;
    int target_w() const;
    bool sim_active() const;
    int sim_grade_centi_pct() const;

    // ---- Desired-command queue (WebSocket thread writes, worker reads) ----
    void post_target(int watts);       // watts > 0 => Erg, else Off (last-write-wins)
    void post_simulation(int grade_centi_pct); // clamp ±2000, mode Sim
    void release();                    // post Off / target 0 (0x05 00 00)
    bool take_desired(DesiredCommand& out); // false when nothing pending

    // ---- Response handshake (worker + callback threads) -------------------
    void set_available(bool available);
    void clear_response();                     // before each write
    void on_indication(std::span<const uint8_t> payload);
    Result await_response(uint8_t opcode, int timeout_ms = 1500);
    // FTMS result code from the last indication (e.g. 0x02 op not supported,
    // 0x03 invalid parameter); 0 when no valid response was seen.
    uint8_t last_result_code() const;

    // Wake a blocked await_response() immediately (called on source shutdown).
    void interrupt();

    // ---- State transitions (worker thread) --------------------------------
    void mark_control_granted();
    void apply_target(int watts);   // record a successful Set Target Power
    void apply_simulation(int grade_centi_pct); // record successful 0x11 grade
    void reset();                   // disconnect: drop control + target + sim

private:
    mutable std::mutex m_;
    std::condition_variable cv_;
    std::optional<std::vector<uint8_t>> response_;
    bool interrupted_ = false;

    bool available_ = false;
    bool has_control_ = false;
    bool erg_active_ = false;
    int target_w_ = 0;
    bool sim_active_ = false;
    int sim_grade_centi_pct_ = 0;
    uint8_t last_result_code_ = 0;
    std::optional<DesiredCommand> desired_;
};

} // namespace caferide::ble
