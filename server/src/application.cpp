#include "application.hpp"

#include <csignal>
#include <cstdio>

namespace caferide {
namespace {

// The running Application, for the signal handler (a single instance per process).
Application* g_app = nullptr;

void handle_signal(int) {
    if (g_app) g_app->stop();
}

} // namespace

Application::Application(CliOptions options)
    : options_(std::move(options)),
      server_(options_.port),
      session_(server_, create_backend(options_.backend)) {}

int Application::run() {
    // Line-buffer stdout so logs are visible immediately when redirected to a
    // file or pipe (block buffering hides output until the buffer fills).
    std::setvbuf(stdout, nullptr, _IOLBF, 0);

    std::signal(SIGINT, handle_signal);
    std::signal(SIGTERM, handle_signal);
    g_app = this;

    if (!server_.start()) {
        std::fprintf(stderr, "failed to start WebSocket server on port %u\n",
                     options_.port);
        return 1;
    }

    if (!session_.start()) {
        std::fprintf(stderr, "failed to start sensor source\n");
        return 1;
    }

    // ws_server.cpp's start() already logs the listening address/port.
    std::printf("[caferide] broadcasting at 10 Hz\n");

    server_.set_on_connect([this](int fd) { session_.on_connect(fd); });
    server_.set_on_message([this](int /*fd*/, const uint8_t* data, size_t len) {
        session_.on_message(data, len);
    });

    server_.run([this] { session_.on_tick(); }, 10);

    session_.stop();
    std::printf("[caferide] shut down\n");
    return 0;
}

} // namespace caferide
