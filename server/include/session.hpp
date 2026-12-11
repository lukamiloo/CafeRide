// Session: owns the resolved backend and orchestrates the poll + broadcast
// loop. All public methods run on the WebSocket event-loop thread.
#pragma once

#include "backend.hpp"
#include "protocol.hpp"
#include "ws_server.hpp"

#include <chrono>
#include <cstdint>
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
    std::vector<uint8_t> trainer_state();
    void broadcast_error(uint16_t code, const std::string& message);

    WebSocketServer& server_;
    Backend backend_;
    const std::vector<SensorInfo>& sensors_;

    const std::chrono::steady_clock::time_point started_;
    int ticks_ = 0;
    bool was_connected_ = false;

    std::vector<uint8_t> last_state_;
    std::vector<uint8_t> last_devices_;
};

} // namespace caferide
