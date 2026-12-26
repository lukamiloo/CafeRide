#include "ws_server.hpp"

#include <openssl/evp.h>

#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sys/socket.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <utility>
#include <poll.h>

namespace caferide {

namespace {

// ---- SHA-1 via OpenSSL (needed for the WebSocket handshake accept key) -------
std::array<uint8_t, 20> sha1(const std::string& data) {
    std::array<uint8_t, 20> out{};
    unsigned int len = 20;
    EVP_MD_CTX* ctx = EVP_MD_CTX_new();
    if (ctx) {
        if (EVP_DigestInit_ex(ctx, EVP_sha1(), nullptr) == 1 &&
            EVP_DigestUpdate(ctx, data.data(), data.size()) == 1 &&
            EVP_DigestFinal_ex(ctx, out.data(), &len) == 1) {
            // Success
        }
        EVP_MD_CTX_free(ctx);
    }
    return out;
}

std::string base64(const uint8_t* data, size_t len) {
    static const char* tbl = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve(((len + 2) / 3) * 4);
    for (size_t i = 0; i < len; i += 3) {
        uint8_t a = data[i];
        uint8_t b = (i + 1 < len) ? data[i + 1] : 0;
        uint8_t c = (i + 2 < len) ? data[i + 2] : 0;
        out += tbl[(a >> 2) & 0x3F];
        out += tbl[((a << 4) | (b >> 4)) & 0x3F];
        out += (i + 1 < len) ? tbl[((b << 2) | (c >> 6)) & 0x3F] : '=';
        out += (i + 2 < len) ? tbl[c & 0x3F] : '=';
    }
    return out;
}

std::string to_lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), ::tolower);
    return s;
}

bool has_header(const std::string& haystack, const std::string& needle) {
    return to_lower(haystack).find(needle) != std::string::npos;
}

std::string header_value(const std::string& headers, const std::string& key) {
    std::string lower = to_lower(headers);
    std::string lkey  = to_lower(key);
    auto colon = lower.find(lkey + ":");
    if (colon == std::string::npos) return "";
    auto start = colon + lkey.size() + 1;
    auto end = headers.find("\r\n", start);
    if (end == std::string::npos) end = headers.size();
    while (start < end && (headers[start] == ' ' || headers[start] == '\t')) ++start;
    while (end > start && (headers[end - 1] == ' ' || headers[end - 1] == '\t')) --end;
    return headers.substr(start, end - start);
}

// Opcodes.
constexpr uint8_t OP_CONT = 0x0, OP_TEXT = 0x1, OP_BINARY = 0x2;
constexpr uint8_t OP_CLOSE = 0x8, OP_PING = 0x9, OP_PONG = 0xA;

} // namespace

WebSocketServer::WebSocketServer(uint16_t port) : port_(port) {}

WebSocketServer::~WebSocketServer() {
    for (auto& c : clients_)
        if (c.fd >= 0) ::close(c.fd);
    if (listen_fd_ >= 0) ::close(listen_fd_);
}

bool WebSocketServer::start() {
    listen_fd_ = ::socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd_ < 0) {
        std::perror("socket");
        return false;
    }

    int one = 1;
    ::setsockopt(listen_fd_, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));

    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(port_);

    if (::bind(listen_fd_, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) < 0) {
        std::perror("bind");
        ::close(listen_fd_);
        listen_fd_ = -1;
        return false;
    }

    if (::listen(listen_fd_, 16) < 0) {
        std::perror("listen");
        ::close(listen_fd_);
        listen_fd_ = -1;
        return false;
    }

    // Non-blocking listener: accept() must return EAGAIN rather than block, so
    // the "accept everything pending, then return to the event loop" pattern
    // in run() cannot stall the tick callback.
    int flags = ::fcntl(listen_fd_, F_GETFL, 0);
    if (flags >= 0) ::fcntl(listen_fd_, F_SETFL, flags | O_NONBLOCK);

    std::printf("[caferide] listening on 0.0.0.0:%u\n", port_);
    return true;
}

bool WebSocketServer::read_exact(int fd, void* buf, size_t len) {
    auto* p = static_cast<uint8_t*>(buf);
    size_t got = 0;
    while (got < len) {
        ssize_t n = ::read(fd, p + got, len - got);
        if (n <= 0) {
            if (n < 0 && errno == EINTR) continue;
            return false;
        }
        got += static_cast<size_t>(n);
    }
    return true;
}

// Read one client frame, unmasking it. Returns false on error/close.
std::vector<uint8_t> WebSocketServer::read_frame(int fd, bool& more, std::string& err) {
    std::vector<uint8_t> header(2);
    if (!read_exact(fd, header.data(), header.size())) {
        err = "read header failed";
        return {};
    }

    bool fin     = (header[0] & 0x80) != 0;
    uint8_t op   = uint8_t(header[0] & 0x0F);
    bool masked = (header[1] & 0x80) != 0;
    uint64_t len  = header[1] & 0x7F;

    if (len == 126) {
        uint8_t ext[2];
        if (!read_exact(fd, ext, 2)) { err = "extended len"; return {}; }
        len = (uint64_t(ext[0]) << 8) | ext[1];
    } else if (len == 127) {
        uint8_t ext[8];
        if (!read_exact(fd, ext, 8)) { err = "extended len"; return {}; }
        len = 0;
        for (int i = 0; i < 8; ++i) len = (len << 8) | ext[i];
    }

    if (len > 64u * 1024u * 1024u) {
        err = "frame too large";
        return {};
    }

    uint8_t mask[4]{};
    if (masked) {
        if (!read_exact(fd, mask, 4)) { err = "mask"; return {}; }
    }

    std::vector<uint8_t> buf(len);
    if (len && !read_exact(fd, buf.data(), len)) {
        err = "payload";
        return {};
    }

    if (masked) {
        for (size_t i = 0; i < buf.size(); ++i)
            buf[i] ^= mask[i & 3];
    }

    // Control frames are part of the protocol but carry no sensor data.
    if (op == OP_CLOSE) {
        // Peer asked to close: surface it as a disconnect so the client is
        // reaped instead of lingering as an empty data frame.
        err = "closed by peer";
        return {};
    }
    if (op == OP_PING) {
        write_frame(fd, OP_PONG, buf.data(), buf.size());
        // `more` means "this fragmented message continues", NOT "keep polling".
        // Leaving it true would make the drain loop block in read() until the
        // client sends more bytes, stalling the event loop (and broadcasts).
        more = false;
        return {};
    }

    more = !fin;
    return buf;
}

bool WebSocketServer::write_frame(int fd, uint8_t opcode, const uint8_t* payload, size_t len) {
    std::vector<uint8_t> header;
    header.push_back(uint8_t(0x80 | opcode));
    if (len < 126) {
        header.push_back(uint8_t(len));
    } else if (len < 65536) {
        header.push_back(uint8_t(126));
        header.push_back(uint8_t((len >> 8) & 0xFF));
        header.push_back(uint8_t(len & 0xFF));
    } else {
        header.push_back(uint8_t(127));
        for (int i = 6; i >= 0; --i) header.push_back(uint8_t((len >> (8 * i)) & 0xFF));
    }

    auto send_all = [&fd](const uint8_t* d, size_t l) {
        size_t sent = 0;
        while (sent < l) {
            ssize_t n = ::write(fd, d + sent, l - sent);
            if (n <= 0) {
                if (n < 0 && errno == EINTR) continue;
                return false;
            }
            sent += static_cast<size_t>(n);
        }
        return true;
    };

    if (!send_all(header.data(), header.size())) return false;
    if (len && !send_all(payload, len)) return false;
    return true;
}

bool WebSocketServer::accept_new() {
    sockaddr_in peer{};
    socklen_t len = sizeof(peer);
    int fd = ::accept(listen_fd_, reinterpret_cast<sockaddr*>(&peer), &len);
    if (fd < 0) return false;  // EAGAIN when no pending connection: not an error

    // Accepted sockets do not inherit O_NONBLOCK reliably across platforms.
    // Force blocking mode so the handshake read below behaves predictably.
    int cflags = ::fcntl(fd, F_GETFL, 0);
    if (cflags >= 0) ::fcntl(fd, F_SETFL, cflags & ~O_NONBLOCK);

    int one = 1;
    ::setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof(one));

    // Read the HTTP upgrade request.
    std::string request;
    char buf[4096];
    while (request.find("\r\n\r\n") == std::string::npos) {
        ssize_t n = ::read(fd, buf, sizeof(buf));
        if (n <= 0) { ::close(fd); return false; }
        request.append(buf, size_t(n));
        if (request.size() > 64u * 1024u) { ::close(fd); return false; }
    }

    std::string key = header_value(request, "sec-websocket-key");
    if (key.empty()) { ::close(fd); return false; }

    // Compute the accept key: base64(sha1(key + GUID)).
    const std::string guid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    std::string concatenated = key + guid;
    auto digest = sha1(concatenated);
    std::string accept = base64(digest.data(), digest.size());

    std::string response = "HTTP/1.1 101 Switching Protocols\r\n"
                           "Upgrade: websocket\r\n"
                           "Connection: Upgrade\r\n"
                           "Sec-WebSocket-Accept: " + accept + "\r\n\r\n";
    const uint8_t* r = reinterpret_cast<const uint8_t*>(response.data());
    size_t sent = 0;
    while (sent < response.size()) {
        ssize_t n = ::write(fd, r + sent, response.size() - sent);
        if (n <= 0) { ::close(fd); return false; }
        sent += static_cast<size_t>(n);
    }

    Client c;
    c.fd = fd;
    clients_.push_back(c);
    std::printf("[caferide] client connected (%zu total)\n", clients_.size());
    if (on_connect_) on_connect_(fd);
    return true;
}

void WebSocketServer::handle_read(Client& c) {
    bool more = true;
    while (more) {
        std::string err;
        auto payload = read_frame(c.fd, more, err);
        if (!err.empty()) {
            close_client(c);
            return;
        }
        if (!payload.empty() && on_message_) {
            on_message_(c.fd, payload.data(), payload.size());
        }
    }
}

void WebSocketServer::close_client(Client& c) {
    if (c.fd >= 0) ::close(c.fd);
    c.fd = -1;
    clients_.erase(std::remove_if(clients_.begin(), clients_.end(),
                                  [&](const Client& x) { return x.fd < 0; }),
                   clients_.end());
    std::printf("[caferide] client disconnected (%zu total)\n", clients_.size());
}

void WebSocketServer::run(std::function<void()> on_tick, int tick_hz) {
    running_ = true;
    const auto tick = std::chrono::milliseconds(1000 / tick_hz);
    auto last_tick = std::chrono::steady_clock::now();

    while (running_) {
        // Build the poll set from the current clients. A vector (rather than a
        // fixed array) means every connected client is polled, so disconnects
        // are noticed even with more than 31 clients.
        std::vector<pollfd> pf;
        pf.reserve(1 + clients_.size());
        pf.push_back({listen_fd_, POLLIN, 0});
        for (auto& c : clients_) {
            if (c.fd >= 0) pf.push_back({c.fd, POLLIN, 0});
        }

        // Short timeout so we notice stop() and fire the tick regularly.
        int rc = ::poll(pf.data(), pf.size(), 50);
        if (rc < 0 && errno == EINTR) continue;
        if (rc < 0) break;

        if (pf[0].revents & POLLIN) {
            while (accept_new() && clients_.size() < 64) {}
        }

        for (size_t i = 1; i < pf.size(); ++i) {
            if (pf[i].revents & POLLIN) {
                bool dead = false;
                // Drain this client's inbound frames.
                bool more = true;
                while (more) {
                    std::string err;
                    auto payload = read_frame(pf[i].fd, more, err);
                    if (!err.empty()) { dead = true; break; }
                    if (!payload.empty() && on_message_) {
                        on_message_(pf[i].fd, payload.data(), payload.size());
                    }
                }
                if (dead) {
                    for (auto& c : clients_)
                        if (c.fd == pf[i].fd) { close_client(c); break; }
                }
            }
        }

        // Reap closed clients.
        clients_.erase(std::remove_if(clients_.begin(), clients_.end(),
                                      [&](const Client& x) { return x.fd < 0; }),
                       clients_.end());

        auto now = std::chrono::steady_clock::now();
        if (now - last_tick >= tick) {
            on_tick();
            last_tick = now;
        }
    }
}

void WebSocketServer::broadcast(const uint8_t* data, size_t len) {
    for (auto& c : clients_) {
        if (c.fd < 0) continue;
        write_frame(c.fd, OP_BINARY, data, len);
    }
}

void WebSocketServer::send_to(int fd, const uint8_t* data, size_t len) {
    if (fd < 0) return;
    write_frame(fd, OP_BINARY, data, len);
}

void WebSocketServer::set_on_connect(std::function<void(int)> handler) {
    on_connect_ = std::move(handler);
}

void WebSocketServer::set_on_message(
    std::function<void(int, const uint8_t*, size_t)> handler) {
    on_message_ = std::move(handler);
}

} // namespace caferide