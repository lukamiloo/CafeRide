// Application: wires the CLI, backend, session and WebSocket server together and
// runs the event loop. main() only parses options and calls run().
#pragma once

#include "cli.hpp"
#include "session.hpp"
#include "ws_server.hpp"

namespace caferide {

class Application {
public:
    explicit Application(CliOptions options);

    // Blocks until stop() or a signal. Returns a process exit code.
    int run();
    void stop() { server_.stop(); }

private:
    CliOptions options_;
    WebSocketServer server_;
    Session session_;
};

} // namespace caferide
