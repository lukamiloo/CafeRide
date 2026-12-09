// Minimal, dependency-free RFC 6455 WebSocket server (binary frames).
// Single-threaded, poll()-based, supports N clients and broadcast.
#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <vector>

namespace caferide {

class WebSocketServer {
public:
    explicit WebSocketServer(uint16_t port);
    ~WebSocketServer();

    WebSocketServer(const WebSocketServer&) = delete;
    WebSocketServer& operator=(const WebSocketServer&) = delete;

    // Bind + listen. Returns false on failure.
    bool start();

    // Run the event loop: accept/read client frames and call on_tick at the
    // given rate. Blocks until stop() or a signal.
    void run(std::function<void()> on_tick, int tick_hz);

    // Ask run() to return on the next loop iteration.
    void stop() { running_ = false; }

    // Broadcast raw bytes as one binary frame to every connected client.
    void broadcast(const uint8_t* data, size_t len);

    // Send raw bytes as one binary frame to a single client (by fd).
    void send_to(int fd, const uint8_t* data, size_t len);

    // Invoked with the client fd immediately after a successful handshake.
    void set_on_connect(std::function<void(int fd)> handler);

    // Invoked with (client fd, payload, length) for every inbound data frame.
    // The callback runs on the event-loop thread, so it must not block.
    void set_on_message(std::function<void(int fd, const uint8_t* data, size_t len)> handler);

private:
    struct Client {
        int fd = -1;
        std::vector<uint8_t> rx; // accumulated inbound bytes
    };

    uint16_t port_;
    int listen_fd_ = -1;
    bool running_ = false;
    std::vector<Client> clients_;
    std::function<void(int)> on_connect_;
    std::function<void(int, const uint8_t*, size_t)> on_message_;

    bool accept_new();
    void handle_read(Client& c);
    void close_client(Client& c);

    // Frame I/O helpers.
    static bool read_exact(int fd, void* buf, size_t len);
    static std::vector<uint8_t> read_frame(int fd, bool& more, std::string& err);
    static bool write_frame(int fd, uint8_t opcode, const uint8_t* payload, size_t len);
};

} // namespace caferide