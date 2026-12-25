#include "ble_control.hpp"

#include "ftms_codec.hpp"

#include <chrono>

namespace caferide::ble {

bool ControlPoint::available() const {
    std::lock_guard<std::mutex> lock(m_);
    return available_;
}

bool ControlPoint::has_control() const {
    std::lock_guard<std::mutex> lock(m_);
    return has_control_;
}

bool ControlPoint::erg_active() const {
    std::lock_guard<std::mutex> lock(m_);
    return erg_active_;
}

int ControlPoint::target_w() const {
    std::lock_guard<std::mutex> lock(m_);
    return target_w_;
}

void ControlPoint::post_target(int watts) {
    std::lock_guard<std::mutex> lock(m_);
    desired_w_ = FtmsCommandCodec::clamp_target_power(watts);
}

void ControlPoint::release() {
    std::lock_guard<std::mutex> lock(m_);
    desired_w_ = 0;
}

bool ControlPoint::take_desired(int& watts_out) {
    std::lock_guard<std::mutex> lock(m_);
    if (desired_w_ < 0) return false;
    watts_out = desired_w_;
    desired_w_ = -1;
    return true;
}

void ControlPoint::set_available(bool available) {
    std::lock_guard<std::mutex> lock(m_);
    available_ = available;
}

void ControlPoint::clear_response() {
    std::lock_guard<std::mutex> lock(m_);
    response_.reset();
}

void ControlPoint::on_indication(std::span<const uint8_t> payload) {
    {
        std::lock_guard<std::mutex> lock(m_);
        response_ = std::vector<uint8_t>(payload.begin(), payload.end());
    }
    cv_.notify_all();
}

ControlPoint::Result ControlPoint::await_response(uint8_t opcode, int timeout_ms) {
    std::unique_lock<std::mutex> lock(m_);
    const bool ready = cv_.wait_for(lock, std::chrono::milliseconds(timeout_ms),
                                    [this] { return response_.has_value() || interrupted_; });
    if (interrupted_) return Result::NoResponse;
    if (!ready) return Result::NoResponse;

    auto resp = std::move(*response_);
    response_.reset();

    if (resp.size() < 3 || resp[0] != FtmsCommandCodec::kResponseOpcode) {
        return Result::Unexpected;
    }
    return (resp[1] == opcode && resp[2] == FtmsCommandCodec::kResultSuccess)
               ? Result::Ok
               : Result::Rejected;
}

void ControlPoint::interrupt() {
    {
        std::lock_guard<std::mutex> lock(m_);
        interrupted_ = true;
    }
    cv_.notify_all();
}

void ControlPoint::mark_control_granted() {
    std::lock_guard<std::mutex> lock(m_);
    has_control_ = true;
}

void ControlPoint::apply_target(int watts) {
    std::lock_guard<std::mutex> lock(m_);
    target_w_ = watts;
    erg_active_ = watts > 0;
}

void ControlPoint::reset() {
    std::lock_guard<std::mutex> lock(m_);
    interrupted_ = false; // allow a restart after interrupt() on stop
    available_ = false;
    has_control_ = false;
    erg_active_ = false;
    target_w_ = 0;
    desired_w_ = -1;
    response_.reset();
}

} // namespace caferide::ble
