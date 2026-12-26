// Session: owns the resolved backend and orchestrates the poll + broadcast
// loop, including the active workout runner. All public methods run on the
// WebSocket event-loop thread.
#pragma once

#include "backend.hpp"
#include "protocol.hpp"
#include "protocol_reader.hpp"
#include "workout.hpp"
#include "workout_store.hpp"
#include "ws_server.hpp"

#include <chrono>
#include <cstdint>
#include <limits>
#include <vector>

namespace caferide {

class Session {
public:
    Session(WebSocketServer& server, Backend backend);

    bool start();   // start the source; false on failure
    void stop();

    // Called once per connected client (after the handshake).
    void on_connect(int fd);

    // Called with each inbound client frame.
    void on_message(const uint8_t* data, size_t len);

    // Called once per tick (10 Hz).
    void on_tick();

private:
    // Inbound message handlers. Each reads its payload via ByteReader; malformed
    // or truncated payloads return early without side effects.
    void on_set_target_power(ByteReader& in);
    void on_set_trainer_sim(ByteReader& in);
    void on_scan(ByteReader& in);
    void on_select_device(ByteReader& in);
    void on_save_workout(ByteReader& in);
    void on_delete_workout(ByteReader& in);
    void on_start_workout(ByteReader& in);
    void on_stop_workout(ByteReader& in);
    void on_set_workout_paused(ByteReader& in);

    std::vector<uint8_t> trainer_state();
    void broadcast_error(uint16_t code, const std::string& message);
    void broadcast_workout_list();

    WebSocketServer& server_;
    Backend backend_;
    const std::vector<SensorInfo>& sensors_;
    WorkoutStore workouts_;
    WorkoutRunner runner_;

    const std::chrono::steady_clock::time_point started_;
    int ticks_ = 0;
    bool was_connected_ = false;

    std::vector<uint8_t> last_state_;
    std::vector<uint8_t> last_devices_;
    std::vector<uint8_t> last_workout_state_;

    // Workout -> trainer target application.
    bool was_workout_active_ = false;
    int last_target_sent_ = std::numeric_limits<int>::min();
    int last_target_mode_ = -1; // -1 = nothing applied yet (ERG=0, SIM=1)
    std::chrono::steady_clock::time_point last_target_apply_{};
    int last_step_applied_ = -1;
};

} // namespace caferide
