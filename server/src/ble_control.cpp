#include "ble_control.hpp"

#include "ftms_codec.hpp"

#include <algorithm>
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

bool ControlPoint::sim_active() const {
    std::lock_guard<std::mutex> lock(m_);
    return sim_active_;
}

int ControlPoint::sim_grade_centi_pct() const {
    std::lock_guard<std::mutex> lock(m_);
    return sim_grade_centi_pct_;
}

void ControlPoint::post_target(int watts) {
    const int clamped = FtmsCommandCodec::clamp_target_power(watts);
    std::lock_guard<std::mutex> lock(m_);
    desired_ = DesiredCommand{clamped > 0 ? DesiredMode::Erg : DesiredMode::Off,
                              clamped, 0};
}

void ControlPoint::post_simulation(int grade_centi_pct) {
    const int clamped =
        FtmsCommandCodec::clamp_sim_grade_centi_pct(grade_centi_pct);
    std::lock_guard<std::mutex> lock(m_);
    desired_ = DesiredCommand{DesiredMode::Sim, 0, clamped};
}

void ControlPoint::release() {
    std::lock_guard<std::mutex> lock(m_);
    desired_ = DesiredCommand{DesiredMode::Off, 0, 0};
}

bool ControlPoint::take_desired(DesiredCommand& out) {
    std::lock_guard<std::mutex> lock(m_);
    if (!desired_) return false;
    out = *desired_;
    desired_.reset();
    return true;
}

void ControlPoint::set_available(bool available) {
    std::lock_guard<std::mutex> lock(m_);
    available_ = available;
}

void ControlPoint::clear_response() {
    std::lock_guard<std::mutex> lock(m_);
    response_.reset();
    last_result_code_ = 0;
}

void ControlPoint::on_indication(std::span<const uint8_t> payload) {
    {
        std::lock_guard<std::mutex> lock(m_);
        response_ = std::vector<uint8_t>(payload.begin(), payload.end());
        last_result_code_ =
            (payload.size() >= 3 && payload[0] == FtmsCommandCodec::kResponseOpcode)
                ? payload[2]
                : 0;
    }
    cv_.notify_all();
}

uint8_t ControlPoint::last_result_code() const {
    std::lock_guard<std::mutex> lock(m_);
    return last_result_code_;
}

ControlPoint::Result ControlPoint::await_response(uint8_t opcode, int timeout_ms) {
    std::unique_lock<std::mutex> lock(m_);
    const bool ready = cv_.wait_for(lock, std::chrono::milliseconds(timeout_ms),
                                    [this] { return response_.has_value() || interrupted_; });
    if (interrupted_ || !ready) {
        last_result_code_ = 0;
        return Result::NoResponse;
    }

    auto resp = std::move(*response_);
    response_.reset();
    last_result_code_ =
        (resp.size() >= 3 && resp[0] == FtmsCommandCodec::kResponseOpcode)
            ? resp[2]
            : 0;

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
    target_w_ = std::clamp(watts, 0, FtmsCommandCodec::kMaxTargetPowerW);
    erg_active_ = target_w_ > 0;
    sim_active_ = false;
    sim_grade_centi_pct_ = 0;
}

void ControlPoint::apply_simulation(int grade_centi_pct) {
    std::lock_guard<std::mutex> lock(m_);
    sim_grade_centi_pct_ =
        FtmsCommandCodec::clamp_sim_grade_centi_pct(grade_centi_pct);
    sim_active_ = true;
    erg_active_ = false;
    target_w_ = 0;
}

void ControlPoint::reset() {
    std::lock_guard<std::mutex> lock(m_);
    interrupted_ = false; // allow a restart after interrupt() on stop
    available_ = false;
    has_control_ = false;
    erg_active_ = false;
    target_w_ = 0;
    sim_active_ = false;
    sim_grade_centi_pct_ = 0;
    last_result_code_ = 0;
    desired_.reset();
    response_.reset();
}

} // namespace caferide::ble
