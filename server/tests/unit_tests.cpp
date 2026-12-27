// Minimal dependency-free unit tests for the pure components: the wire protocol
// builders and the BLE parsers. Run via CTest (`ctest`) or directly.
#include "ble_control.hpp"
#include "ble_device_registry.hpp"
#include "ble_parsers.hpp"
#include "ble_sensor_cache.hpp"
#include "ftms_codec.hpp"
#include "protocol.hpp"
#include "protocol_reader.hpp"
#include "sensors.hpp"
#include "workout.hpp"
#include "workout_store.hpp"

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <set>
#include <string>
#include <thread>
#include <vector>

namespace {

int checks = 0;
int failures = 0;

void check(bool cond, const char* expr, int line) {
    ++checks;
    if (!cond) {
        ++failures;
        std::printf("  FAIL line %d: %s\n", line, expr);
    }
}

#define CHECK(cond) check((cond), #cond, __LINE__)

void check_eq_int(int64_t actual, int64_t expected, int line) {
    ++checks;
    if (actual != expected) {
        ++failures;
        std::printf("  FAIL line %d: expected %lld, got %lld\n", line,
                    static_cast<long long>(expected), static_cast<long long>(actual));
    }
}

#define CHECK_EQ(actual, expected) check_eq_int((actual), (expected), __LINE__)

float f32_at(const std::vector<uint8_t>& v, size_t off) {
    float f;
    std::memcpy(&f, v.data() + off, 4);
    return f;
}

void test_protocol() {
    std::printf("protocol\n");

    // SENSOR_DATA: type, len, then sensor_id:u16 metric:u8 value:f32 ts:u32.
    auto data = caferide::build_sensor_data(
        {{0x0001, caferide::METRIC_POWER, 123.5f, 42}});
    CHECK_EQ(data.size(), 3u + 11u);
    CHECK_EQ(data[0], 0x01);
    CHECK_EQ(data[1], 11); // payload length
    CHECK_EQ(data[2], 0);
    CHECK_EQ(data[3] | (data[4] << 8), 0x0001); // sensor_id
    CHECK_EQ(data[5], caferide::METRIC_POWER);
    CHECK(std::fabs(f32_at(data, 6) - 123.5f) < 1e-4f);
    CHECK_EQ(data[10] | (data[11] << 8) | (data[12] << 16) | (data[13] << 24), 42);

    // SENSOR_LIST.
    const std::vector<caferide::SensorInfo> sensors = {
        {0x0001, "Power", caferide::METRIC_POWER},
    };
    auto list = caferide::build_sensor_list(sensors);
    CHECK_EQ(list[0], 0x02);
    CHECK_EQ(list[1], 8);   // payload: u16 id + u8 len + 5-byte name
    CHECK_EQ(list[3] | (list[4] << 8), 0x0001); // id
    CHECK_EQ(list[5], 5);   // name length
    CHECK(std::string(list.begin() + 6, list.end()) == "Power");

    // TRAINER_STATE: mode:u8 target:i16 control:u8 sim_grade_centi_pct:i16.
    auto state = caferide::build_trainer_state(caferide::TRAINER_MODE_ERG, 150,
                                               caferide::TRAINER_CONTROL_ACQUIRED);
    CHECK_EQ(state.size(), 9u);
    CHECK_EQ(state[0], 0x06);
    CHECK_EQ(state[1], 6);
    CHECK_EQ(state[2], 0);
    CHECK_EQ(state[3], caferide::TRAINER_MODE_ERG);
    CHECK_EQ(state[4] | (state[5] << 8), 150);
    CHECK_EQ(state[6], caferide::TRAINER_CONTROL_ACQUIRED);
    CHECK_EQ(state[7] | (state[8] << 8), 0); // default trailing sim grade

    // SIM mode appends signed i16 LE grade centi-percent.
    auto sim = caferide::build_trainer_state(caferide::TRAINER_MODE_SIM, 0,
                                             caferide::TRAINER_CONTROL_ACQUIRED, 390);
    CHECK_EQ(sim.size(), 9u);
    CHECK_EQ(sim[3], caferide::TRAINER_MODE_SIM);
    CHECK_EQ(sim[4] | (sim[5] << 8), 0);
    CHECK_EQ(sim[6], caferide::TRAINER_CONTROL_ACQUIRED);
    CHECK_EQ(sim[7], 0x86);
    CHECK_EQ(sim[8], 0x01);
    auto neg = caferide::build_trainer_state(caferide::TRAINER_MODE_SIM, 0,
                                             caferide::TRAINER_CONTROL_ACQUIRED, -250);
    CHECK_EQ(neg[7], 0x06);
    CHECK_EQ(neg[8], 0xFF);

    // HEARTBEAT.
    auto hb = caferide::build_heartbeat(1234);
    CHECK_EQ(hb[0], 0x03);
    CHECK_EQ(hb[1], 4);
    CHECK_EQ(hb[3] | (hb[4] << 8) | (hb[5] << 16) | (hb[6] << 24), 1234);

    // ERROR: code:u16 msg_len:u16 message.
    auto err = caferide::build_error(caferide::ERR_BLE_CONNECT, "boom");
    CHECK_EQ(err[0], 0x04);
    CHECK_EQ(err[3] | (err[4] << 8), caferide::ERR_BLE_CONNECT);
    CHECK_EQ(err[5] | (err[6] << 8), 4); // "boom"
    CHECK(std::string(err.begin() + 7, err.end()) == "boom");

    // DEVICE_LIST.
    std::vector<caferide::DeviceInfo> devices = {
        {caferide::DeviceKind::Trainer, -47, true, "abc", "Hammer"},
        {caferide::DeviceKind::HeartRate, 0, false, "xyz", "Polar"},
    };
    auto dl = caferide::build_device_list(devices);
    CHECK_EQ(dl[0], 0x07);
    CHECK_EQ(dl[3], 2); // count
    // First record: kind, rssi, connected, id_len, id, name_len, name.
    CHECK_EQ(dl[4], static_cast<uint8_t>(caferide::DeviceKind::Trainer));
    CHECK_EQ(static_cast<int8_t>(dl[5]), -47);
    CHECK_EQ(dl[6], 1); // connected
    CHECK_EQ(dl[7], 3); // "abc"
    CHECK(std::string(dl.begin() + 8, dl.begin() + 11) == "abc");
}

void test_protocol_reader() {
    std::printf("protocol reader\n");

    // Little-endian unsigned/signed integer and float reads.
    {
        const std::vector<uint8_t> bytes = {
            0x34, 0x12,                                     // u16 = 0x1234
            0xFE, 0xFF,                                     // i16 = -2
            0x78, 0x56, 0x34, 0x12,                         // u32 = 0x12345678
            0x00, 0x00, 0xC0, 0x3F,                         // f32 = 1.5
            0xFB,                                           // i8 = -5
            0x03, 'a', 'b', 'c',                            // str8 = "abc"
            0x01, 0x02, 0x03,                               // raw bytes
        };
        caferide::ByteReader r(bytes);
        uint16_t u16 = 0;
        int16_t i16 = 0;
        uint32_t u32 = 0;
        float f32 = 0.0f;
        int8_t i8 = 0;
        std::string s;
        std::span<const uint8_t> raw;

        CHECK(r.read_u16(u16));
        CHECK_EQ(u16, 0x1234);
        CHECK(r.read_i16(i16));
        CHECK_EQ(i16, -2);
        CHECK(r.read_u32(u32));
        CHECK_EQ(u32, 0x12345678u);
        CHECK(r.read_f32(f32));
        CHECK(std::fabs(f32 - 1.5f) < 1e-6f);
        CHECK(r.read_i8(i8));
        CHECK_EQ(i8, -5);
        CHECK_EQ(r.position(), 13u);
        CHECK_EQ(r.remaining(), bytes.size() - 13);
        CHECK(r.read_str8(s));
        CHECK(s == "abc");
        CHECK(r.read_bytes(3, raw));
        CHECK_EQ(raw.size(), 3u);
        CHECK_EQ(raw[0], 0x01);
        CHECK_EQ(raw[2], 0x03);
        CHECK(r.at_end());
        CHECK_EQ(r.remaining(), 0u);
    }

    // Bounds failures do not advance the reader.
    {
        const std::vector<uint8_t> bytes = {0x05, 'a', 'b'};
        caferide::ByteReader r(bytes);
        uint8_t u8 = 0;
        uint32_t u32 = 0;
        float f32 = 0.0f;
        std::string s;
        std::span<const uint8_t> raw;

        CHECK(r.read_u8(u8));
        CHECK_EQ(u8, 0x05);
        CHECK(!r.read_str8(s)); // claims 5 bytes, only 2 remain
        CHECK_EQ(r.position(), 1u);
        CHECK(!r.read_u32(u32));
        CHECK(!r.read_f32(f32));
        CHECK(!r.read_bytes(3, raw));
        CHECK_EQ(r.position(), 1u);
        CHECK(r.read_bytes(2, raw));
        CHECK(!r.read_u8(u8));
        CHECK(r.at_end());
        CHECK(!r.skip(1));
    }
    {
        const std::vector<uint8_t> empty;
        caferide::ByteReader r(empty);
        uint8_t u8 = 0;
        uint16_t u16 = 0;
        int16_t i16 = 0;
        uint32_t u32 = 0;
        float f32 = 0.0f;
        std::string s;
        CHECK(!r.read_u8(u8));
        CHECK(!r.read_u16(u16));
        CHECK(!r.read_i16(i16));
        CHECK(!r.read_u32(u32));
        CHECK(!r.read_f32(f32));
        CHECK(!r.read_str8(s));
        CHECK_EQ(r.remaining(), 0u);
    }

    // parse_frame: valid frames.
    {
        auto hb = caferide::build_heartbeat(1234);
        auto frame = caferide::parse_frame(hb);
        CHECK(frame.has_value());
        if (frame) {
            CHECK_EQ(frame->type, caferide::MSG_HEARTBEAT);
            CHECK_EQ(frame->payload.size(), 4u);
            caferide::ByteReader r(frame->payload);
            uint32_t uptime = 0;
            CHECK(r.read_u32(uptime));
            CHECK_EQ(uptime, 1234u);
            CHECK(r.at_end());
        }
        const std::vector<uint8_t> scan = {caferide::MSG_SCAN, 0, 0};
        auto scan_frame = caferide::parse_frame(scan);
        CHECK(scan_frame.has_value());
        if (scan_frame) {
            CHECK(scan_frame->type == caferide::MSG_SCAN);
            CHECK_EQ(scan_frame->payload.size(), 0u);
        }
        // SET_TRAINER_SIM frame is known and decodes its trailing i16 grade.
        const std::vector<uint8_t> sim = {caferide::MSG_SET_TRAINER_SIM, 2, 0,
                                          0x86, 0x01};
        auto sim_frame = caferide::parse_frame(sim);
        CHECK(sim_frame.has_value());
        if (sim_frame) {
            CHECK_EQ(sim_frame->type, caferide::MSG_SET_TRAINER_SIM);
            CHECK_EQ(sim_frame->payload.size(), 2u);
            caferide::ByteReader r(sim_frame->payload);
            int16_t grade = 0;
            CHECK(r.read_i16(grade));
            CHECK_EQ(grade, 390);
            CHECK(r.at_end());
        }
    }

    // parse_frame: structural failures.
    {
        const std::vector<uint8_t> short_header = {caferide::MSG_SCAN, 0};
        CHECK(!caferide::parse_frame(short_header).has_value());
        const std::vector<uint8_t> empty;
        CHECK(!caferide::parse_frame(empty).has_value());
        const std::vector<uint8_t> truncated_payload = {caferide::MSG_HEARTBEAT, 4, 0, 1, 2};
        CHECK(!caferide::parse_frame(truncated_payload).has_value());
        const std::vector<uint8_t> trailing = {caferide::MSG_SCAN, 0, 0, 0};
        CHECK(!caferide::parse_frame(trailing).has_value());
        const std::vector<uint8_t> wrong_declared = {caferide::MSG_HEARTBEAT, 3, 0, 1, 2, 3, 4};
        CHECK(!caferide::parse_frame(wrong_declared).has_value());
    }

    // parse_frame: unknown type codes are rejected.
    {
        const std::vector<uint8_t> unknown_low = {0x00, 0, 0};
        const std::vector<uint8_t> unknown_high = {0x7F, 0, 0};
        const std::vector<uint8_t> unknown_ff = {0xFF, 0, 0};
        const std::vector<uint8_t> unknown_12 = {0x12, 0, 0};
        CHECK(!caferide::parse_frame(unknown_low).has_value());
        CHECK(!caferide::parse_frame(unknown_high).has_value());
        CHECK(!caferide::parse_frame(unknown_ff).has_value());
        CHECK(!caferide::parse_frame(unknown_12).has_value());
        CHECK(caferide::is_known_message_type(caferide::MSG_SET_TRAINER_SIM));
    }
}

void test_generated_protocol() {
    std::printf("generated protocol\n");
    static_assert(caferide::MSG_SENSOR_DATA == 0x01);
    static_assert(caferide::MSG_WORKOUT_STATE == 0x10);
    static_assert(caferide::MSG_SET_TRAINER_SIM == 0x11);
    static_assert(caferide::TRAINER_MODE_SIM == 2);
    static_assert(caferide::ERR_WORKOUT_ACTIVE == 8);
    static_assert(caferide::METRIC_ENERGY == 5);
    static_assert(caferide::TRAINER_CONTROL_ACQUIRED == 2);
    static_assert(static_cast<uint8_t>(caferide::WorkoutStatus::Finished) ==
                  caferide::WORKOUT_STATUS_FINISHED);
    static_assert(static_cast<uint8_t>(caferide::WorkoutPauseReason::Trainer) ==
                  caferide::WORKOUT_PAUSE_TRAINER);
    static_assert(static_cast<uint8_t>(caferide::DeviceKind::Cadence) ==
                  caferide::DEVICE_KIND_CADENCE);

    CHECK_EQ(caferide::MSG_SENSOR_DATA, 0x01);
    CHECK_EQ(caferide::MSG_SENSOR_LIST, 0x02);
    CHECK_EQ(caferide::MSG_HEARTBEAT, 0x03);
    CHECK_EQ(caferide::MSG_ERROR, 0x04);
    CHECK_EQ(caferide::MSG_SET_TARGET_POWER, 0x05);
    CHECK_EQ(caferide::MSG_TRAINER_STATE, 0x06);
    CHECK_EQ(caferide::MSG_DEVICE_LIST, 0x07);
    CHECK_EQ(caferide::MSG_SCAN, 0x08);
    CHECK_EQ(caferide::MSG_SELECT_DEVICE, 0x09);
    CHECK_EQ(caferide::MSG_SAVE_WORKOUT, 0x0A);
    CHECK_EQ(caferide::MSG_DELETE_WORKOUT, 0x0B);
    CHECK_EQ(caferide::MSG_START_WORKOUT, 0x0C);
    CHECK_EQ(caferide::MSG_STOP_WORKOUT, 0x0D);
    CHECK_EQ(caferide::MSG_SET_WORKOUT_PAUSED, 0x0E);
    CHECK_EQ(caferide::MSG_WORKOUT_LIST, 0x0F);
    CHECK_EQ(caferide::MSG_WORKOUT_STATE, 0x10);
    CHECK_EQ(caferide::MSG_SET_TRAINER_SIM, 0x11);
    CHECK_EQ(caferide::ERR_SENSOR_DISCONNECTED, 1);
    CHECK_EQ(caferide::ERR_WORKOUT_ACTIVE, 8);
    CHECK_EQ(caferide::TRAINER_MODE_OFF, 0);
    CHECK_EQ(caferide::TRAINER_MODE_ERG, 1);
    CHECK_EQ(caferide::TRAINER_MODE_SIM, 2);
    CHECK_EQ(caferide::TRAINER_CONTROL_UNAVAILABLE, 0);
    CHECK_EQ(caferide::TRAINER_CONTROL_AVAILABLE, 1);
    CHECK_EQ(caferide::TRAINER_CONTROL_ACQUIRED, 2);
    CHECK_EQ(caferide::DEVICE_KIND_TRAINER, 0);
    CHECK_EQ(caferide::DEVICE_KIND_HR, 1);
    CHECK_EQ(caferide::DEVICE_KIND_CADENCE, 2);
    CHECK_EQ(caferide::METRIC_POWER, 0);
    CHECK_EQ(caferide::METRIC_ENERGY, 5);
    CHECK_EQ(caferide::WORKOUT_STATUS_IDLE, 0);
    CHECK_EQ(caferide::WORKOUT_STATUS_FINISHED, 3);
    CHECK_EQ(caferide::WORKOUT_PAUSE_NONE, 0);
    CHECK_EQ(caferide::WORKOUT_PAUSE_TRAINER, 2);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_GENERAL, 0);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_BASE, 1);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_RECOVERY, 2);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_TEMPO, 3);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_SWEET_SPOT, 4);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_THRESHOLD, 5);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_VO2_MAX, 6);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_SPRINT, 7);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_CLIMB, 8);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_MIXED, 9);
    CHECK_EQ(caferide::WORKOUT_CATEGORY_WARMUP, 10);
    CHECK_EQ(caferide::WORKOUT_DIFFICULTY_EASY, 0);
    CHECK_EQ(caferide::WORKOUT_DIFFICULTY_MODERATE, 1);
    CHECK_EQ(caferide::WORKOUT_DIFFICULTY_HARD, 2);
    CHECK_EQ(caferide::WORKOUT_DIFFICULTY_EXTREME, 3);
    static_assert(static_cast<uint8_t>(caferide::WorkoutCategory::Mixed) ==
                  caferide::WORKOUT_CATEGORY_MIXED);
    static_assert(static_cast<uint8_t>(caferide::WorkoutDifficulty::Extreme) ==
                  caferide::WORKOUT_DIFFICULTY_EXTREME);
}

void test_parsers() {
    std::printf("parsers\n");
    using namespace caferide::ble;

    // Heart rate, 8-bit format: [flags=0x00][bpm=80].
    {
        const std::vector<uint8_t> bytes{0x00, 0x50};
        auto bpm = parse_heart_rate(bytes);
        CHECK(bpm.has_value());
        if (bpm) CHECK_EQ(static_cast<int>(*bpm), 80);
    }

    // Heart rate, 16-bit format: [flags=0x01][bpm le16=52].
    {
        const std::vector<uint8_t> bytes{0x01, 0x34, 0x00};
        auto bpm = parse_heart_rate(bytes);
        CHECK(bpm.has_value());
        if (bpm) CHECK_EQ(static_cast<int>(*bpm), 52);
    }

    // Heart rate, zero → nullopt.
    {
        const std::vector<uint8_t> bytes{0x00, 0x00};
        CHECK(!parse_heart_rate(bytes).has_value());
    }

    // Indoor Bike Data: speed + cadence + power.
    // flags = 0x0044 (instant cadence | instant power), then speed(2), cadence(2), power(2).
    {
        const std::vector<uint8_t> bytes{0x44, 0x00, 0x00, 0x00, 0xB4, 0x00, 0xC8, 0x00};
        auto s = parse_indoor_bike(bytes);
        CHECK(s.has_value());
        if (s) {
            CHECK(s->speed_mps.has_value());
            CHECK(s->cadence_rpm.has_value());
            CHECK(s->power_w.has_value());
            if (s->cadence_rpm) CHECK(std::fabs(*s->cadence_rpm - 90.0f) < 1e-4f);
            if (s->power_w) CHECK_EQ(static_cast<int>(*s->power_w), 200);
        }
    }

    // Cycling Power: flags = 0x0020 (crank data), power + revs + time.
    {
        const std::vector<uint8_t> bytes{0x20, 0x00, 0xC8, 0x00, 0x64, 0x00, 0x88, 0x13};
        auto s = parse_cycling_power(bytes);
        CHECK(s.has_value());
        if (s) {
            CHECK_EQ(static_cast<int>(s->power_w), 200);
            CHECK(s->crank_revs.has_value());
            CHECK(s->crank_time1024.has_value());
            if (s->crank_revs) CHECK_EQ(*s->crank_revs, 100);
            if (s->crank_time1024) CHECK_EQ(*s->crank_time1024, 5000);
        }
    }

    // Crank cadence: 2 revs over 1024 ticks = 120 rpm.
    {
        CrankCadence cadence;
        CHECK(!cadence.update(0, 0).has_value()); // first sample: no baseline
        auto rpm = cadence.update(2, 1024);
        CHECK(rpm.has_value());
        if (rpm) CHECK(std::fabs(*rpm - 120.0f) < 1e-4f);

        // Gap longer than ~4 s (>= 4096 ticks) is rejected.
        CHECK(!cadence.update(10, 1024 + 4096).has_value());
    }

    // CSC Measurement: flags=0x02 (crank only), revs=100, time=5000.
    {
        const std::vector<uint8_t> bytes{0x02, 0x64, 0x00, 0x88, 0x13};
        auto s = parse_csc(bytes);
        CHECK(s.has_value());
        if (s) {
            CHECK(s->crank_revs.has_value());
            CHECK(s->crank_time1024.has_value());
            if (s->crank_revs) CHECK_EQ(*s->crank_revs, 100);
            if (s->crank_time1024) CHECK_EQ(*s->crank_time1024, 5000);
        }
    }

    // CSC Measurement with wheel first (0x03): skip 6 wheel bytes, then crank.
    {
        const std::vector<uint8_t> bytes{0x03, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00,
                                         0x0A, 0x00, 0x00, 0x02};
        auto s = parse_csc(bytes);
        CHECK(s.has_value());
        if (s && s->crank_revs) CHECK_EQ(*s->crank_revs, 10);
    }

    // CSC Measurement with no crank flag -> no crank fields.
    {
        const std::vector<uint8_t> bytes{0x00};
        auto s = parse_csc(bytes);
        CHECK(s.has_value());
        if (s) CHECK(!s->crank_revs.has_value());
    }
}

void test_ftms_codec() {
    using namespace caferide::ble;
    std::printf("ftms codec\n");

    CHECK_EQ(FtmsCommandCodec::kOpcodeRequestControl, 0x00);
    CHECK_EQ(FtmsCommandCodec::kOpcodeSetTargetPower, 0x05);
    CHECK_EQ(FtmsCommandCodec::kResponseOpcode, 0x80);
    CHECK_EQ(FtmsCommandCodec::kResultSuccess, 0x01);
    CHECK_EQ(FtmsCommandCodec::kMinTargetPowerW, 0);
    CHECK_EQ(FtmsCommandCodec::kMaxTargetPowerW, 2000);

    auto req = FtmsCommandCodec::request_control();
    CHECK_EQ(req.size(), 1u);
    if (req.size() == 1) CHECK_EQ(req[0], 0x00);

    auto check_target = [](int watts, uint8_t lo, uint8_t hi) {
        auto b = FtmsCommandCodec::set_target_power(watts);
        CHECK_EQ(b.size(), 3u);
        if (b.size() == 3) {
            CHECK_EQ(b[0], 0x05);
            CHECK_EQ(b[1], lo);
            CHECK_EQ(b[2], hi);
        }
    };
    check_target(0, 0x00, 0x00);
    check_target(150, 0x96, 0x00);
    check_target(2000, 0xD0, 0x07);
    // Clamps to 0..2000 W.
    check_target(-50, 0x00, 0x00);
    check_target(2500, 0xD0, 0x07);

    CHECK_EQ(FtmsCommandCodec::clamp_target_power(-1), 0);
    CHECK_EQ(FtmsCommandCodec::clamp_target_power(0), 0);
    CHECK_EQ(FtmsCommandCodec::clamp_target_power(150), 150);
    CHECK_EQ(FtmsCommandCodec::clamp_target_power(2000), 2000);
    CHECK_EQ(FtmsCommandCodec::clamp_target_power(2001), 2000);

    // Set Indoor Bike Simulation Parameters (0x11).
    CHECK_EQ(FtmsCommandCodec::kOpcodeSetSimulationParams, 0x11);
    CHECK_EQ(FtmsCommandCodec::kResultOpNotSupported, 0x02);
    CHECK_EQ(FtmsCommandCodec::kResultInvalidParameter, 0x03);
    CHECK_EQ(FtmsCommandCodec::kMinSimGradeCentiPct, -2000);
    CHECK_EQ(FtmsCommandCodec::kMaxSimGradeCentiPct, 2000);
    CHECK_EQ(FtmsCommandCodec::kSimWindMsTimes1000, 0);
    CHECK_EQ(FtmsCommandCodec::kSimCrrTimes10000, 50);
    CHECK_EQ(FtmsCommandCodec::kSimCwTimes100, 21);
    CHECK_EQ(FtmsCommandCodec::clamp_sim_grade_centi_pct(-2500), -2000);
    CHECK_EQ(FtmsCommandCodec::clamp_sim_grade_centi_pct(-250), -250);
    CHECK_EQ(FtmsCommandCodec::clamp_sim_grade_centi_pct(0), 0);
    CHECK_EQ(FtmsCommandCodec::clamp_sim_grade_centi_pct(390), 390);
    CHECK_EQ(FtmsCommandCodec::clamp_sim_grade_centi_pct(2500), 2000);

    auto check_sim = [](int grade, const std::vector<uint8_t>& expected) {
        const auto b = FtmsCommandCodec::simulation_params(grade);
        CHECK_EQ(b.size(), 7u);
        CHECK(b == expected);
    };
    // Fixed wind 0, Crr 50 (0.005), Cw 21 (0.21); only grade is dynamic.
    check_sim(0, {0x11, 0x00, 0x00, 0x00, 0x00, 0x32, 0x15});
    check_sim(390, {0x11, 0x00, 0x00, 0x86, 0x01, 0x32, 0x15});
    check_sim(-250, {0x11, 0x00, 0x00, 0x06, 0xFF, 0x32, 0x15});
    // Clamps to ±20 % (±2000 centi-percent).
    check_sim(2000, {0x11, 0x00, 0x00, 0xD0, 0x07, 0x32, 0x15});
    check_sim(2500, {0x11, 0x00, 0x00, 0xD0, 0x07, 0x32, 0x15});
    check_sim(-2000, {0x11, 0x00, 0x00, 0x30, 0xF8, 0x32, 0x15});
    check_sim(-5000, {0x11, 0x00, 0x00, 0x30, 0xF8, 0x32, 0x15});
}

void test_control_point() {
    using namespace caferide::ble;
    using Mode = ControlPoint::DesiredMode;
    std::printf("control point\n");

    ControlPoint cp;
    CHECK(!cp.available());
    CHECK(!cp.has_control());
    CHECK(!cp.erg_active());
    CHECK_EQ(cp.target_w(), 0);
    CHECK(!cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 0);
    CHECK_EQ(cp.last_result_code(), 0);
    ControlPoint::DesiredCommand cmd;
    CHECK(!cp.take_desired(cmd));

    // Target queue: clamp, last-write-wins, consumed by take_desired.
    cp.post_target(150);
    cp.post_target(200);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Erg);
    CHECK_EQ(cmd.watts, 200);
    CHECK_EQ(cmd.grade_centi_pct, 0);
    CHECK(!cp.take_desired(cmd));
    cp.post_target(-25);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Off);
    CHECK_EQ(cmd.watts, 0);
    cp.post_target(9999);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Erg);
    CHECK_EQ(cmd.watts, 2000);
    cp.post_target(180);
    cp.release();
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Off);
    CHECK_EQ(cmd.watts, 0);
    CHECK(!cp.take_desired(cmd));

    // Simulation queue: clamp ±2000, last-write-wins across ERG/SIM/OFF.
    cp.post_simulation(390);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Sim);
    CHECK_EQ(cmd.watts, 0);
    CHECK_EQ(cmd.grade_centi_pct, 390);
    cp.post_target(150);
    cp.post_simulation(-250);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Sim);
    CHECK_EQ(cmd.grade_centi_pct, -250);
    cp.post_simulation(2500);
    CHECK(cp.take_desired(cmd));
    CHECK_EQ(cmd.grade_centi_pct, 2000);
    cp.post_simulation(-9999);
    CHECK(cp.take_desired(cmd));
    CHECK_EQ(cmd.grade_centi_pct, -2000);
    cp.post_simulation(390);
    cp.post_target(0);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Off);
    CHECK(!cp.take_desired(cmd));

    cp.set_available(true);
    CHECK(cp.available());
    cp.set_available(false);
    CHECK(!cp.available());

    // clear_response drops a pending indication and result code.
    cp.on_indication(std::vector<uint8_t>{0x80, 0x00, 0x01});
    cp.clear_response();
    CHECK_EQ(cp.last_result_code(), 0);
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::NoResponse);

    // Indication decoding: Ok / Rejected / Unexpected / short + result code.
    cp.on_indication(std::vector<uint8_t>{0x80, 0x00, 0x01});
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::Ok);
    CHECK_EQ(cp.last_result_code(), 0x01);
    cp.on_indication(std::vector<uint8_t>{0x80, 0x00, 0x02});
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::Rejected);
    CHECK_EQ(cp.last_result_code(), 0x02);
    cp.on_indication(std::vector<uint8_t>{0x80, 0x11, 0x03});
    CHECK(cp.await_response(0x11, 10) == ControlPoint::Result::Rejected);
    CHECK_EQ(cp.last_result_code(), 0x03);
    cp.on_indication(std::vector<uint8_t>{0x80, 0x05, 0x01});
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::Rejected);
    cp.on_indication(std::vector<uint8_t>{0x7f, 0x00, 0x01});
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::Unexpected);
    CHECK_EQ(cp.last_result_code(), 0);
    cp.on_indication(std::vector<uint8_t>{0x80, 0x00});
    CHECK(cp.await_response(0x00, 10) == ControlPoint::Result::Unexpected);
    CHECK_EQ(cp.last_result_code(), 0);

    // interrupt() wakes a blocked await_response immediately.
    {
        std::atomic<int> result{-1};
        std::thread waiter([&] {
            result.store(static_cast<int>(cp.await_response(0x05, 5000)));
        });
        std::this_thread::sleep_for(std::chrono::milliseconds(30));
        const auto t0 = std::chrono::steady_clock::now();
        cp.interrupt();
        waiter.join();
        const auto elapsed_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                                    std::chrono::steady_clock::now() - t0)
                                    .count();
        CHECK_EQ(result.load(), static_cast<int>(ControlPoint::Result::NoResponse));
        CHECK(elapsed_ms < 1000);
    }

    // reset() clears flags/interrupt/desired/sim and re-arms await_response().
    cp.apply_simulation(390);
    cp.post_simulation(500);
    cp.reset();
    CHECK(!cp.available());
    CHECK(!cp.has_control());
    CHECK(!cp.erg_active());
    CHECK_EQ(cp.target_w(), 0);
    CHECK(!cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 0);
    CHECK_EQ(cp.last_result_code(), 0);
    CHECK(!cp.take_desired(cmd));
    cp.on_indication(std::vector<uint8_t>{0x80, 0x05, 0x01});
    CHECK(cp.await_response(0x05, 10) == ControlPoint::Result::Ok);

    // apply_target records a successful target and ERG state.
    cp.mark_control_granted();
    CHECK(cp.has_control());
    cp.apply_target(150);
    CHECK_EQ(cp.target_w(), 150);
    CHECK(cp.erg_active());
    CHECK(!cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 0);
    cp.apply_target(0);
    CHECK_EQ(cp.target_w(), 0);
    CHECK(!cp.erg_active());

    // apply_simulation clears ERG, tracks mode/grade, and clamps.
    cp.apply_target(150);
    cp.apply_simulation(390);
    CHECK(cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 390);
    CHECK(!cp.erg_active());
    CHECK_EQ(cp.target_w(), 0);
    cp.apply_simulation(9999);
    CHECK_EQ(cp.sim_grade_centi_pct(), 2000);

    // Redundancy: same SIM grade matches confirmed state; leaving SIM for OFF
    // differs from confirmed state so 0x05 00 00 is still written.
    cp.post_simulation(2000);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Sim);
    CHECK_EQ(cmd.grade_centi_pct, cp.sim_grade_centi_pct());
    cp.post_target(0);
    CHECK(cp.take_desired(cmd));
    CHECK(cmd.mode == Mode::Off);
    CHECK(cp.sim_active());
    CHECK(!cp.erg_active());
    cp.apply_target(0);
    CHECK(!cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 0);
    CHECK(!cp.erg_active());

    // apply_target from SIM switches back to ERG and clears sim state.
    cp.apply_simulation(390);
    cp.apply_target(150);
    CHECK(cp.erg_active());
    CHECK(!cp.sim_active());
    CHECK_EQ(cp.sim_grade_centi_pct(), 0);
    CHECK_EQ(cp.target_w(), 150);
}

void test_mock_trainer_sim() {
    std::printf("mock trainer sim\n");

    caferide::MockSensorSource mock;
    CHECK(mock.start());
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
    CHECK(!mock.erg_active());

    // ERG -> SIM clears ERG and clamps grade.
    CHECK(mock.set_target_power(150));
    CHECK(mock.erg_active());
    CHECK_EQ(mock.target_power(), 150);
    CHECK(mock.set_simulation(390));
    CHECK(mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 390);
    CHECK(!mock.erg_active());
    CHECK_EQ(mock.target_power(), 0);
    CHECK(mock.set_simulation(-250));
    CHECK_EQ(mock.sim_grade_centi_pct(), -250);
    CHECK(mock.set_simulation(5000));
    CHECK_EQ(mock.sim_grade_centi_pct(), 2000);
    CHECK(mock.set_simulation(-5000));
    CHECK_EQ(mock.sim_grade_centi_pct(), -2000);

    // Manual ERG (including target 0) clears simulation state.
    CHECK(mock.set_target_power(200));
    CHECK(mock.erg_active());
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
    CHECK_EQ(mock.target_power(), 200);
    CHECK(mock.set_simulation(390));
    CHECK(mock.sim_active());
    CHECK(mock.set_target_power(0));
    CHECK(!mock.erg_active());
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
    CHECK_EQ(mock.target_power(), 0);

    // Release clears both ERG and simulation.
    CHECK(mock.set_simulation(390));
    mock.release_control();
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
    CHECK(!mock.erg_active());
    CHECK_EQ(mock.target_power(), 0);

    // Mock cadence flows through companion and trainer switches without
    // requiring any extra cadence source setup.
    float cadence = -1.f;
    uint32_t cadence_ts = 0;
    CHECK(mock.latest(0x0003, caferide::METRIC_CADENCE, cadence, cadence_ts));
    CHECK(cadence >= 0.f);
    CHECK(mock.select("mock-cad-2", caferide::DeviceKind::Cadence));
    CHECK(mock.select("mock-trainer-2", caferide::DeviceKind::Trainer));
    bool trainer_connected = false;
    bool cadence_connected = false;
    for (const auto& d : mock.devices()) {
        if (d.connected && d.kind == caferide::DeviceKind::Trainer) trainer_connected = true;
        if (d.connected && d.kind == caferide::DeviceKind::Cadence) cadence_connected = true;
    }
    CHECK(trainer_connected);
    CHECK(cadence_connected);
    CHECK(mock.latest(0x0003, caferide::METRIC_CADENCE, cadence, cadence_ts));
    mock.stop();
    CHECK(!mock.latest(0x0003, caferide::METRIC_CADENCE, cadence, cadence_ts));
}

void test_sensor_cache() {
    using namespace caferide::ble;
    using Clock = SensorCache::Clock;
    constexpr uint8_t kPower = caferide::METRIC_POWER;
    constexpr uint8_t kCadence = caferide::METRIC_CADENCE;
    constexpr uint8_t kSpeed = caferide::METRIC_SPEED;
    constexpr uint8_t kDistance = caferide::METRIC_DISTANCE;
    constexpr uint8_t kHeartRate = caferide::METRIC_HEART_RATE;
    std::printf("sensor cache\n");

    SensorCache cache;
    std::atomic<bool> trainer_connected{false};
    std::atomic<bool> cadence_connected{false};
    auto latest = [&](uint8_t metric, float& v, uint32_t& t) {
        return cache.latest(metric, trainer_connected, cadence_connected, v, t);
    };
    const auto t0 = Clock::now();
    float value = 0.f;
    uint32_t ts = 0;

    // Trainer not connected: latest() refuses even after samples arrive.
    const std::vector<uint8_t> bike{0x44, 0x00, 0x10, 0x0E, 0xB4, 0x00, 0xC8, 0x00};
    // flags=0x0044: speed=3600 (0.01 km/h -> 10 m/s), cadence=180 (90 rpm),
    // power=200 W.
    cache.on_bike(bike, t0);
    CHECK(!latest(kPower, value, ts));

    trainer_connected.store(true);
    CHECK(latest(kPower, value, ts));
    CHECK(std::fabs(value - 200.f) < 1e-4f);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 90.f) < 1e-4f);
    CHECK(latest(kSpeed, value, ts));
    CHECK(std::fabs(value - 10.f) < 1e-3f);
    CHECK(latest(kDistance, value, ts));
    CHECK(std::fabs(value) < 1e-4f);

    // Distance integrates speed over a sane dt (< 2 s).
    cache.on_bike(bike, t0 + std::chrono::seconds(1));
    CHECK(latest(kDistance, value, ts));
    CHECK(std::fabs(value - 10.f) < 1e-2f);
    // Larger gaps do not integrate.
    cache.on_bike(bike, t0 + std::chrono::seconds(5));
    CHECK(latest(kDistance, value, ts));
    CHECK(std::fabs(value - 10.f) < 1e-2f);

    // HR sample.
    cache.on_hr(std::vector<uint8_t>{0x00, 0x50}, t0);
    CHECK(latest(kHeartRate, value, ts));
    CHECK(std::fabs(value - 80.f) < 1e-4f);

    // Dedicated cadence sensor overrides trainer cadence while connected.
    cache.on_csc(std::vector<uint8_t>{0x02, 0x00, 0x00, 0x00, 0x00}, t0);
    cache.on_csc(std::vector<uint8_t>{0x02, 0x02, 0x00, 0x00, 0x04}, t0);
    cadence_connected.store(true);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);
    cadence_connected.store(false);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 90.f) < 1e-4f);

    // clear_for(Trainer) resets trainer metrics, not HR/cadence cache.
    cache.clear_for(caferide::DeviceKind::Trainer);
    CHECK(!latest(kPower, value, ts));
    CHECK(!latest(kCadence, value, ts));
    CHECK(!latest(kSpeed, value, ts));
    CHECK(!latest(kDistance, value, ts));
    CHECK(latest(kHeartRate, value, ts));
    cadence_connected.store(true);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);

    // clear_for(Cadence) only clears dedicated cadence; HR stays.
    cache.clear_for(caferide::DeviceKind::Cadence);
    CHECK(!latest(kCadence, value, ts));
    CHECK(latest(kHeartRate, value, ts));
}

void test_cadence_source_precedence() {
    using namespace caferide::ble;
    using Clock = SensorCache::Clock;
    constexpr uint8_t kPower = caferide::METRIC_POWER;
    constexpr uint8_t kCadence = caferide::METRIC_CADENCE;
    std::printf("cadence source precedence\n");

    auto bike_cadence = [](uint16_t half_rpm) {
        return std::vector<uint8_t>{0x05, 0x00, static_cast<uint8_t>(half_rpm & 0xff),
                                    static_cast<uint8_t>(half_rpm >> 8)};
    };
    auto cps_cadence = [](uint16_t watts, uint16_t revs, uint16_t time1024) {
        return std::vector<uint8_t>{
            0x20, 0x00, static_cast<uint8_t>(watts & 0xff),
            static_cast<uint8_t>(watts >> 8), static_cast<uint8_t>(revs & 0xff),
            static_cast<uint8_t>(revs >> 8), static_cast<uint8_t>(time1024 & 0xff),
            static_cast<uint8_t>(time1024 >> 8)};
    };
    auto csc = [](uint16_t revs, uint16_t time1024) {
        return std::vector<uint8_t>{0x02, static_cast<uint8_t>(revs & 0xff),
                                    static_cast<uint8_t>(revs >> 8),
                                    static_cast<uint8_t>(time1024 & 0xff),
                                    static_cast<uint8_t>(time1024 >> 8)};
    };

    SensorCache cache;
    std::atomic<bool> trainer_connected{false};
    std::atomic<bool> cadence_connected{false};
    auto latest = [&](uint8_t metric, float& v, uint32_t& t) {
        return cache.latest(metric, trainer_connected, cadence_connected, v, t);
    };
    const auto t0 = Clock::now();
    float value = 0.f;
    uint32_t ts = 0;

    // Dedicated-only ownership: a connected cadence sensor does not depend on
    // the trainer slot and exclusively owns cadence.
    cache.on_bike(bike_cadence(180), t0); // 90 rpm trainer fallback
    cache.on_csc(csc(0, 0), t0);
    cache.on_csc(csc(2, 1024), t0 + std::chrono::seconds(1)); // 120 rpm
    cadence_connected.store(true);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);
    CHECK(!latest(kPower, value, ts)); // still no trainer-sourced power

    // Both connected: a fresh trainer sample cannot override or blend with
    // the dedicated sensor.
    trainer_connected.store(true);
    cache.on_bike(bike_cadence(140), t0 + std::chrono::seconds(2)); // 70 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);
    cache.on_trainer_csc(csc(0, 0), t0);
    cache.on_trainer_csc(csc(1, 1024), t0 + std::chrono::seconds(1)); // 60 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);

    // Dedicated sensor drops: deterministically fall back to the trainer's
    // freshest built-in cadence (FTMS primary once it reported non-zero).
    cadence_connected.store(false);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 70.f) < 1e-3f);
    cache.clear_for(caferide::DeviceKind::Cadence);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 70.f) < 1e-3f);

    // Dedicated connects again but has not produced a sample yet: never leak
    // the trainer fallback into an exclusively-owned cadence slot.
    cadence_connected.store(true);
    CHECK(!latest(kCadence, value, ts));
    // Reconnect baseline was reset by clear_for(Cadence): first CSC sample
    // only establishes the baseline, second yields the new cadence.
    cache.on_csc(csc(10, 0), t0 + std::chrono::seconds(3));
    CHECK(!latest(kCadence, value, ts));
    cache.on_csc(csc(12, 1024), t0 + std::chrono::seconds(4)); // 120 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);

    // trainer link drops while the dedicated sensor stays connected: cadence
    // keeps flowing from the dedicated sensor.
    cache.clear_for(caferide::DeviceKind::Trainer);
    trainer_connected.store(false);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);
    // Without either source cadence disappears.
    cadence_connected.store(false);
    CHECK(!latest(kCadence, value, ts));

    // Trainer-only CPS fallback (standalone power meter / trainer without
    // FTMS cadence).
    trainer_connected.store(true);
    cache.on_cps(cps_cadence(210, 0, 0), t0);
    CHECK(latest(kPower, value, ts));
    CHECK(std::fabs(value - 210.f) < 1e-3f);
    CHECK(!latest(kCadence, value, ts)); // first crank event is baseline only
    cache.on_cps(cps_cadence(215, 1, 1024), t0 + std::chrono::seconds(1)); // 60 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 60.f) < 1e-3f);

    // Trainer CPS cadence-only handler updates fallback cadence without
    // overwriting FTMS-sourced power.
    cache.clear_for(caferide::DeviceKind::Trainer);
    cache.on_bike(bike_cadence(180), t0); // FTMS power absent, cadence 90 rpm
    cache.on_trainer_cps_cadence(cps_cadence(999, 0, 0), t0);
    cache.on_trainer_cps_cadence(cps_cadence(999, 1, 1024),
                                 t0 + std::chrono::seconds(1)); // 60 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 90.f) < 1e-3f); // FTMS cadence stays primary

    // FTMS never reports non-zero cadence (e.g. firmware quirk): CPS/CSC
    // trainer cadence is the automatic fallback.
    cache.clear_for(caferide::DeviceKind::Trainer);
    cache.on_bike(bike_cadence(0), t0);
    cache.on_trainer_cps_cadence(cps_cadence(150, 0, 0), t0);
    cache.on_trainer_cps_cadence(cps_cadence(150, 1, 1024),
                                 t0 + std::chrono::seconds(1)); // 60 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 60.f) < 1e-3f);
    // Once FTMS reports a real cadence it becomes primary deterministically.
    cache.on_bike(bike_cadence(180), t0 + std::chrono::seconds(2)); // 90 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 90.f) < 1e-3f);

    // Trainer-only CSC service cadence works through the same fallback path.
    cache.clear_for(caferide::DeviceKind::Trainer);
    cache.on_trainer_csc(csc(0, 0), t0);
    cache.on_trainer_csc(csc(2, 1024), t0 + std::chrono::seconds(1)); // 120 rpm
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value - 120.f) < 1e-3f);

    // Zero cadence is a valid trainer sample, not a missing one.
    cache.clear_for(caferide::DeviceKind::Trainer);
    cache.on_bike(bike_cadence(0), t0);
    CHECK(latest(kCadence, value, ts));
    CHECK(std::fabs(value) < 1e-4f);
}

void test_device_registry() {
    using namespace caferide::ble;
    using caferide::DeviceInfo;
    using caferide::DeviceKind;
    std::printf("device registry\n");

    DeviceRegistry registry;
    CHECK(registry.devices().empty());
    CHECK(!registry.contains("t1", DeviceKind::Trainer));
    CHECK(!registry.is_active("t1", DeviceKind::Trainer));

    // set_active inserts an unknown id at the front as connected.
    registry.set_active(DeviceKind::Trainer, "t1");
    auto devices = registry.devices();
    CHECK_EQ(devices.size(), 1u);
    if (!devices.empty()) {
        CHECK(devices[0].id == "t1");
        CHECK(devices[0].kind == DeviceKind::Trainer);
        CHECK(devices[0].connected);
        CHECK_EQ(devices[0].rssi, 0);
    }
    CHECK(registry.contains("t1", DeviceKind::Trainer));
    CHECK(registry.is_active("t1", DeviceKind::Trainer));
    CHECK(!registry.contains("t1", DeviceKind::HeartRate));

    // merge preserves a missing active link at the front as connected.
    registry.merge_scan_results(std::vector<DeviceInfo>{
        {DeviceKind::HeartRate, -50, false, "h1", "Strap"},
        {DeviceKind::Trainer, -40, false, "t2", "Trainer2"},
    });
    devices = registry.devices();
    CHECK_EQ(devices.size(), 3u);
    if (devices.size() == 3) {
        CHECK(devices[0].id == "t1");
        CHECK(devices[0].connected);
        CHECK(devices[1].id == "h1");
        CHECK(!devices[1].connected);
        CHECK(devices[2].id == "t2");
        CHECK(!devices[2].connected);
    }

    // Active id present in scan results is marked connected and not duplicated.
    registry.merge_scan_results(std::vector<DeviceInfo>{
        {DeviceKind::Trainer, -35, false, "t1", "Trainer1"},
        {DeviceKind::HeartRate, -55, false, "h1", "Strap"},
    });
    devices = registry.devices();
    CHECK_EQ(devices.size(), 2u);
    if (devices.size() == 2) {
        CHECK(devices[0].id == "t1");
        CHECK(devices[0].connected);
        CHECK_EQ(devices[0].rssi, -35);
        CHECK(devices[1].id == "h1");
        CHECK(!devices[1].connected);
    }

    auto lookup = registry.lookup("t1", DeviceKind::Trainer);
    CHECK(lookup.found);
    CHECK(lookup.active);
    lookup = registry.lookup("h1", DeviceKind::Trainer);
    CHECK(!lookup.found);
    CHECK(!lookup.active);

    registry.clear_active(DeviceKind::Trainer);
    CHECK(!registry.is_active("t1", DeviceKind::Trainer));
    devices = registry.devices();
    if (!devices.empty()) CHECK(!devices[0].connected);
}

void test_workout_runner() {
    using Runner = caferide::WorkoutRunner;
    using Clock = Runner::Clock;
    using WStatus = caferide::WorkoutStatus;
    using PReason = caferide::WorkoutPauseReason;

    caferide::Workout w;
    w.id = "w1";
    w.name = "Test";
    w.steps = {
        {"Flat", 10, 100, 100, 0},
        {"Ramp", 10, 100, 200, 90},
    };

    const auto t0 = Clock::now();
    auto at = [&](double s) {
        return t0 + std::chrono::duration_cast<Clock::duration>(
                        std::chrono::duration<double>(s));
    };
    // Tick in 0.5 s increments (real ticks are 0.1 s; this also stays inside
    // the per-tick advance cap).
    auto advance = [&](Runner& r, double& cur, double to, bool ready = true) {
        while (cur + 0.5 <= to + 1e-9) {
            cur += 0.5;
            r.tick(at(cur), ready);
        }
        if (cur < to - 1e-9) {
            cur = to;
            r.tick(at(cur), ready);
        }
    };

    Runner r;
    r.start(w, t0);
    {
        double cur = 0.0;
        CHECK(r.active());
        CHECK(r.status() == WStatus::Running);
        CHECK_EQ(r.target_power_w(), 100);

        auto s = r.snapshot();
        CHECK_EQ(s.step_index, 0);
        CHECK_EQ(s.step_count, 2);
        CHECK_EQ(s.step_remaining_s, 10);
        CHECK_EQ(s.workout_remaining_s, 20);
        CHECK_EQ(s.total_elapsed_s, 0);
        CHECK(s.step_label == "Flat");

        // Halfway through the flat step.
        advance(r, cur, 5.0);
        s = r.snapshot();
        CHECK(r.status() == WStatus::Running);
        CHECK_EQ(r.target_power_w(), 100);
        CHECK_EQ(s.step_index, 0);
        CHECK_EQ(s.step_remaining_s, 5);
        CHECK_EQ(s.workout_remaining_s, 15);
        CHECK_EQ(s.total_elapsed_s, 5);

        // Exactly at the boundary -> step 1, target starts at the ramp's start.
        advance(r, cur, 10.0);
        s = r.snapshot();
        CHECK_EQ(s.step_index, 1);
        CHECK_EQ(s.step_remaining_s, 10);
        CHECK_EQ(s.total_elapsed_s, 10);
        CHECK_EQ(r.target_power_w(), 100);
        CHECK_EQ(s.target_cadence_rpm, 90);
        CHECK(s.step_label == "Ramp");

        // Mid-ramp: 100 -> 200 over 10 s at 5 s = 150 W.
        advance(r, cur, 15.0);
        s = r.snapshot();
        CHECK_EQ(s.step_index, 1);
        CHECK_EQ(r.target_power_w(), 150);
        CHECK_EQ(s.target_power_w, 150);
        CHECK_EQ(s.step_remaining_s, 5);
        CHECK_EQ(s.total_elapsed_s, 15);

        // Complete.
        advance(r, cur, 20.0);
        s = r.snapshot();
        CHECK(r.status() == WStatus::Finished);
        CHECK(!r.active());
        CHECK_EQ(r.target_power_w(), 0);
        CHECK_EQ(s.total_elapsed_s, 20);
        CHECK_EQ(s.workout_remaining_s, 0);
        CHECK(s.workout_id == "w1");
    }

    // Stop resets to Idle.
    r.start(w, at(0.0));
    {
        double cur = 0.0;
        advance(r, cur, 2.0);
        r.stop();
        CHECK(!r.active());
        CHECK(r.status() == WStatus::Idle);
        CHECK_EQ(r.target_power_w(), 0);
        CHECK(r.snapshot().workout_id.empty());
    }

    // User pause freezes elapsed time; resume continues.
    Runner r2;
    r2.start(w, at(0.0));
    {
        double cur = 0.0;
        advance(r2, cur, 3.0);
        CHECK_EQ(r2.snapshot().total_elapsed_s, 3);
        r2.set_user_paused(true, at(3.0));
        CHECK(r2.status() == WStatus::Paused);
        CHECK(r2.snapshot().pause_reason == PReason::User);
        r2.tick(at(6.0), true); // 3 s pass while paused
        CHECK_EQ(r2.snapshot().total_elapsed_s, 3);
        r2.set_user_paused(false, at(6.0));
        r2.tick(at(7.0), true);
        CHECK(r2.status() == WStatus::Running);
        CHECK_EQ(r2.snapshot().total_elapsed_s, 4);
    }

    // Auto-pause when the trainer isn't ready; resumes when it is.
    Runner r3;
    r3.start(w, at(0.0));
    {
        double cur = 0.0;
        advance(r3, cur, 1.0);
        CHECK_EQ(r3.snapshot().total_elapsed_s, 1);
        r3.tick(at(2.0), false);
        CHECK(r3.status() == WStatus::Paused);
        CHECK(r3.snapshot().pause_reason == PReason::Trainer);
        CHECK_EQ(r3.snapshot().total_elapsed_s, 1);
        r3.tick(at(5.0), true); // trainer returns 3 s later; capped advance
        CHECK(r3.status() == WStatus::Running);
        CHECK_EQ(r3.snapshot().total_elapsed_s, 2);
    }

    // An event-loop stall (long gap between ticks) must not fast-forward the
    // workout: a single tick advances at most 1 s.
    Runner r4;
    r4.start(w, at(0.0));
    r4.tick(at(15.0), true);
    CHECK(r4.status() == WStatus::Running);
    CHECK_EQ(r4.snapshot().total_elapsed_s, 1);
    CHECK_EQ(r4.snapshot().step_index, 0);

    // Validation.
    std::string err;
    caferide::Workout good;
    good.name = "Good";
    good.steps = {{"", 60, 100, 100, 0}};
    CHECK(caferide::validate_workout(good, err));
    caferide::Workout bad = good;
    bad.steps[0].duration_s = 0;
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.steps.clear();
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.name = "a|b";
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.steps[0].target_cadence_rpm = 5;
    CHECK(!caferide::validate_workout(bad, err));

    // Classification metadata validation (category, difficulty, description).
    caferide::Workout meta_good = good;
    meta_good.category = caferide::WorkoutCategory::Threshold;
    meta_good.difficulty = caferide::WorkoutDifficulty::Hard;
    meta_good.description = "Two hard ten-minute efforts.";
    CHECK(caferide::validate_workout(meta_good, err));
    bad = good;
    bad.category = static_cast<caferide::WorkoutCategory>(11);
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("category") != std::string::npos);
    bad = good;
    bad.difficulty = static_cast<caferide::WorkoutDifficulty>(4);
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("difficulty") != std::string::npos);
    bad = good;
    bad.description = std::string(161, 'x');
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("description") != std::string::npos);
    bad = good;
    bad.description = "too|many";
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.description = "line\nbreak";
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.description = std::string(160, 'x');
    CHECK(caferide::validate_workout(bad, err));
}

void test_workout_mixed() {
    using Runner = caferide::WorkoutRunner;
    using Clock = Runner::Clock;
    using WStatus = caferide::WorkoutStatus;
    using Mode = caferide::WorkoutStepMode;

    std::printf("workout mixed ERG/SIM\n");

    // Validation: mixed ERG + SIM steps, grade bounds, invalid modes.
    std::string err;
    caferide::Workout good;
    good.name = "Mixed";
    good.steps = {
        {"Erg", 60, 100, 150, 90},
        {"Climb", 120, 0, 0, 0, Mode::Sim, -2000, 2000},
    };
    CHECK(caferide::validate_workout(good, err));

    caferide::Workout bad = good;
    bad.steps[1].start_grade_centi_pct = -2001;
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("grade") != std::string::npos);
    bad = good;
    bad.steps[1].end_grade_centi_pct = 2001;
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("grade") != std::string::npos);
    bad = good;
    bad.steps[1].mode = static_cast<Mode>(2);
    CHECK(!caferide::validate_workout(bad, err));
    CHECK(err.find("mode") != std::string::npos);
    bad = good;
    bad.steps[0].start_power_w = 2001;
    CHECK(!caferide::validate_workout(bad, err));
    bad = good;
    bad.steps[1].target_cadence_rpm = 10;
    CHECK(!caferide::validate_workout(bad, err));

    // Runner: ERG -> SIM ramp -> SIM descent ramp -> ERG ramp.
    caferide::Workout w;
    w.id = "mix";
    w.name = "Mixed";
    w.steps = {
        {"Warm", 10, 100, 100, 80},
        {"Climb", 10, 0, 0, 0, Mode::Sim, 0, 1000},
        {"Descent", 10, 0, 0, 0, Mode::Sim, 1000, -500},
        {"Ramp", 10, 100, 200, 90},
    };
    CHECK(caferide::validate_workout(w, err));

    const auto t0 = Clock::now();
    auto at = [&](double s) {
        return t0 + std::chrono::duration_cast<Clock::duration>(
                        std::chrono::duration<double>(s));
    };
    auto advance = [&](Runner& r, double& cur, double to, bool ready = true) {
        while (cur + 0.5 <= to + 1e-9) {
            cur += 0.5;
            r.tick(at(cur), ready);
        }
        if (cur < to - 1e-9) {
            cur = to;
            r.tick(at(cur), ready);
        }
    };

    Runner r;
    r.start(w, t0);
    double cur = 0.0;
    {
        auto s = r.snapshot();
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_ERG);
        CHECK_EQ(s.target_power_w, 100);
        CHECK_EQ(s.target_grade_centi_pct, 0);
        CHECK_EQ(r.target_power_w(), 100);
        CHECK_EQ(r.target_grade_centi_pct(), 0);
        CHECK(r.target_mode() == Mode::Erg);

        // SIM ramp: midpoint of 0..+10.00 % (0..1000) is +5.00 % (500).
        advance(r, cur, 10.0);
        s = r.snapshot();
        CHECK_EQ(s.step_index, 1);
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_SIM);
        CHECK_EQ(s.target_power_w, 0);
        CHECK_EQ(s.target_grade_centi_pct, 0);
        CHECK_EQ(r.target_power_w(), 0);
        CHECK(r.target_mode() == Mode::Sim);
        advance(r, cur, 15.0);
        s = r.snapshot();
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_SIM);
        CHECK_EQ(s.target_power_w, 0);
        CHECK_EQ(s.target_grade_centi_pct, 500);
        CHECK_EQ(r.target_grade_centi_pct(), 500);

        // SIM descent ramp: +10.00 % -> -5.00 %, midpoint = +2.50 % (250).
        advance(r, cur, 20.0);
        s = r.snapshot();
        CHECK_EQ(s.step_index, 2);
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_SIM);
        CHECK_EQ(s.target_grade_centi_pct, 1000);
        advance(r, cur, 25.0);
        s = r.snapshot();
        CHECK_EQ(s.target_grade_centi_pct, 250);
        CHECK_EQ(r.target_grade_centi_pct(), 250);
        advance(r, cur, 30.0);
        s = r.snapshot();
        CHECK_EQ(s.step_index, 3);
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_ERG);
        CHECK_EQ(s.target_power_w, 100);
        CHECK_EQ(s.target_grade_centi_pct, 0);

        // ERG ramp resumes: midpoint of 100 -> 200 = 150 W, no grade.
        advance(r, cur, 35.0);
        s = r.snapshot();
        CHECK_EQ(s.target_power_w, 150);
        CHECK_EQ(s.target_grade_centi_pct, 0);
        CHECK_EQ(r.target_power_w(), 150);
        CHECK_EQ(r.target_grade_centi_pct(), 0);

        advance(r, cur, 40.0);
        s = r.snapshot();
        CHECK(r.status() == WStatus::Finished);
        CHECK(!r.active());
        CHECK_EQ(s.target_power_w, 0);
        CHECK_EQ(s.target_grade_centi_pct, 0);
        CHECK_EQ(r.target_grade_centi_pct(), 0);
    }

    // Pausing keeps the current SIM target and mode exposed.
    Runner rp;
    rp.start(w, at(0.0));
    {
        double c = 0.0;
        advance(rp, c, 15.0);
        rp.set_user_paused(true, at(15.0));
        auto s = rp.snapshot();
        CHECK(s.status == WStatus::Paused);
        CHECK(s.target_mode == caferide::WORKOUT_STEP_MODE_SIM);
        CHECK_EQ(s.target_grade_centi_pct, 500);
    }
}

void test_workout_protocol() {
    std::printf("workout protocol\n");

    caferide::Workout w;
    w.id = "w1";
    w.name = "Mix";
    w.steps = {
        {"Erg", 60, 100, 150, 90},
        {"Sim", 120, 0, 0, 0, caferide::WorkoutStepMode::Sim, -250, 750},
    };
    auto list = caferide::build_workout_list({w});
    CHECK_EQ(list[0], caferide::MSG_WORKOUT_LIST);
    CHECK_EQ(list[1] | (list[2] << 8), list.size() - 3);
    auto ru16 = [](const std::vector<uint8_t>& b, size_t o) {
        return static_cast<int>(b[o]) | (static_cast<int>(b[o + 1]) << 8);
    };
    auto ri16 = [&](const std::vector<uint8_t>& b, size_t o) {
        const int v = ru16(b, o);
        return v >= 0x8000 ? v - 0x10000 : v;
    };
    size_t off = 3;
    CHECK_EQ(list[off++], 1); // workout count
    CHECK_EQ(list[off], 2);   // id "w1"
    off += 1 + list[off];
    CHECK_EQ(list[off], 3); // name "Mix"
    off += 1 + list[off];
    CHECK_EQ(list[off++], 2); // step count

    // Step 1: ERG, powers 100 -> 150, cadence 90, grades 0, label "Erg".
    CHECK_EQ(ru16(list, off), 60);
    off += 2;
    CHECK_EQ(ru16(list, off), 100);
    off += 2;
    CHECK_EQ(ru16(list, off), 150);
    off += 2;
    CHECK_EQ(list[off++], 90);
    CHECK_EQ(list[off++], caferide::WORKOUT_STEP_MODE_ERG);
    CHECK_EQ(ri16(list, off), 0);
    off += 2;
    CHECK_EQ(ri16(list, off), 0);
    off += 2;
    CHECK_EQ(list[off], 3);
    off += 1;
    CHECK(std::string(list.begin() + off, list.begin() + off + 3) == "Erg");
    off += 3;

    // Step 2: SIM, grade ramp -2.50 % (-250) -> +7.50 % (750), label "Sim".
    CHECK_EQ(ru16(list, off), 120);
    off += 2;
    CHECK_EQ(ru16(list, off), 0);
    off += 2;
    CHECK_EQ(ru16(list, off), 0);
    off += 2;
    CHECK_EQ(list[off++], 0);
    CHECK_EQ(list[off++], caferide::WORKOUT_STEP_MODE_SIM);
    CHECK_EQ(ri16(list, off), -250);
    off += 2;
    CHECK_EQ(ri16(list, off), 750);
    off += 2;
    CHECK_EQ(list[off], 3);
    off += 1;
    CHECK(std::string(list.begin() + off, list.begin() + off + 3) == "Sim");
    off += 3;

    // Trailing classification block: meta_count, category, difficulty, desc.
    CHECK_EQ(list[off++], 1); // metadata count matches workout count
    CHECK_EQ(list[off++], caferide::WORKOUT_CATEGORY_GENERAL);
    CHECK_EQ(list[off++], caferide::WORKOUT_DIFFICULTY_MODERATE);
    CHECK_EQ(list[off++], 0); // empty description
    CHECK_EQ(off, list.size());

    // Classification metadata is carried for each workout, and invalid values
    // fall back to safe defaults on the wire.
    caferide::Workout tagged = w;
    tagged.category = caferide::WorkoutCategory::Mixed;
    tagged.difficulty = caferide::WorkoutDifficulty::Extreme;
    tagged.description = "Race day";
    auto tagged_list = caferide::build_workout_list({tagged});
    CHECK_EQ(tagged_list[0], caferide::MSG_WORKOUT_LIST);
    CHECK_EQ(tagged_list[1] | (tagged_list[2] << 8), tagged_list.size() - 3);
    const size_t tail = 1 + 1 + 1 + 1 + 8; // meta_count + cat + diff + len + text
    CHECK(tagged_list.size() > tail);
    const size_t t = tagged_list.size() - tail;
    CHECK_EQ(tagged_list[t], 1);
    CHECK_EQ(tagged_list[t + 1], caferide::WORKOUT_CATEGORY_MIXED);
    CHECK_EQ(tagged_list[t + 2], caferide::WORKOUT_DIFFICULTY_EXTREME);
    CHECK_EQ(tagged_list[t + 3], 8);
    CHECK(std::string(tagged_list.begin() + t + 4, tagged_list.end()) == "Race day");

    caferide::Workout invalid_meta = w;
    invalid_meta.category = static_cast<caferide::WorkoutCategory>(200);
    invalid_meta.difficulty = static_cast<caferide::WorkoutDifficulty>(200);
    auto sanitized = caferide::build_workout_list({invalid_meta});
    CHECK_EQ(sanitized[sanitized.size() - 4], 1); // meta_count
    CHECK_EQ(sanitized[sanitized.size() - 3],
             caferide::WORKOUT_CATEGORY_GENERAL);
    CHECK_EQ(sanitized[sanitized.size() - 2],
             caferide::WORKOUT_DIFFICULTY_MODERATE);
    CHECK_EQ(sanitized[sanitized.size() - 1], 0); // empty description

    // WORKOUT_STATE appends target_mode + target_grade_centi_pct.
    caferide::WorkoutSnapshot snap;
    snap.status = caferide::WorkoutStatus::Running;
    snap.workout_id = "w1";
    snap.workout_name = "Mix";
    snap.step_index = 1;
    snap.step_count = 2;
    snap.step_label = "Sim";
    snap.step_duration_s = 120;
    snap.step_remaining_s = 60;
    snap.target_power_w = 0;
    snap.target_mode = caferide::WORKOUT_STEP_MODE_SIM;
    snap.target_grade_centi_pct = -425;
    snap.target_cadence_rpm = 85;
    snap.total_elapsed_s = 30;
    snap.workout_remaining_s = 90;
    auto ws = caferide::build_workout_state(snap);
    CHECK_EQ(ws[0], caferide::MSG_WORKOUT_STATE);
    CHECK_EQ(ws[1] | (ws[2] << 8), ws.size() - 3);
    CHECK_EQ(ws[ws.size() - 3], caferide::WORKOUT_STEP_MODE_SIM);
    CHECK_EQ(ri16(ws, ws.size() - 2), -425);
}

void test_trainer_mode_switching() {
    std::printf("trainer mode switching\n");
    caferide::MockSensorSource mock;
    CHECK(mock.start());

    // ERG -> SIM: simulation replaces ERG with no stale target power.
    CHECK(mock.set_target_power(180));
    CHECK(mock.erg_active());
    CHECK_EQ(mock.target_power(), 180);
    CHECK(!mock.sim_active());
    CHECK(mock.set_simulation(425));
    CHECK(mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 425);
    CHECK(!mock.erg_active());
    CHECK_EQ(mock.target_power(), 0);

    // SIM -> ERG: ERG clears the simulation grade.
    CHECK(mock.set_target_power(150));
    CHECK(mock.erg_active());
    CHECK_EQ(mock.target_power(), 150);
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);

    // SIM 0 % is still an active simulation target, not OFF.
    CHECK(mock.set_simulation(0));
    CHECK(mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
    CHECK(!mock.erg_active());
    CHECK_EQ(mock.target_power(), 0);

    // SIM -> ERG 0 W maps to released/off, clearing simulation.
    CHECK(mock.set_target_power(0));
    CHECK(!mock.erg_active());
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.target_power(), 0);
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);

    // Release clears both modes.
    CHECK(mock.set_simulation(-350));
    CHECK(mock.sim_active());
    mock.release_control();
    CHECK(!mock.erg_active());
    CHECK(!mock.sim_active());
    CHECK_EQ(mock.sim_grade_centi_pct(), 0);
}

void test_workout_store() {
    namespace fs = std::filesystem;
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    const fs::path dir =
        fs::temp_directory_path() / ("caferide-workouts-test-" + std::to_string(stamp));
    const fs::path path = dir / "workouts";

    // First load with no file seeds the full sample catalog.
    caferide::WorkoutStore store(path.string());
    store.load();
    CHECK_EQ(store.all().size(), 38);
    CHECK(store.find("preset-warmup").has_value());
    CHECK(store.find("preset-threshold").has_value());
    CHECK(store.find("preset-sweetspot").has_value());
    CHECK(fs::exists(path));

    // Every seeded preset is valid, stable-id, described and classified with
    // at least one ERG-only, one SIM-only and one mixed ERG+SIM workout.
    {
        int erg_only = 0, sim_only = 0, mixed = 0;
        bool seen_category[11] = {};
        bool seen_difficulty[4] = {};
        int shortest_s = 1 << 30;
        int longest_s = 0;
        std::string verr;
        for (const auto& w : store.all()) {
            CHECK(w.id.rfind("preset-", 0) == 0);
            CHECK(!w.description.empty());
            CHECK(caferide::validate_workout(w, verr));
            const int cat = static_cast<int>(w.category);
            const int diff = static_cast<int>(w.difficulty);
            if (cat >= 0 && cat <= 10) seen_category[cat] = true;
            if (diff >= 0 && diff <= 3) seen_difficulty[diff] = true;
            int total_s = 0;
            bool has_erg = false, has_sim = false;
            for (const auto& st : w.steps) {
                total_s += st.duration_s;
                if (st.mode == caferide::WorkoutStepMode::Sim) {
                    has_sim = true;
                } else {
                    has_erg = true;
                }
            }
            if (total_s < shortest_s) shortest_s = total_s;
            if (total_s > longest_s) longest_s = total_s;
            if (has_erg && has_sim) ++mixed;
            else if (has_sim) ++sim_only;
            else ++erg_only;
        }
        CHECK_EQ(erg_only, 27);
        CHECK_EQ(sim_only, 8);
        CHECK_EQ(mixed, 3);
        // All 10 training categories (General is the custom fallback) and all
        // four difficulties are represented; session lengths span 5–120 min.
        for (int i = 1; i <= 10; ++i) CHECK(seen_category[i]);
        CHECK(!seen_category[caferide::WORKOUT_CATEGORY_GENERAL]);
        for (int i = 0; i <= 3; ++i) CHECK(seen_difficulty[i]);
        CHECK(shortest_s >= 300);
        CHECK_EQ(longest_s, 7200);
    }
    // Every preset id is unique and the seed-v3/v4 climb presets are present.
    {
        std::set<std::string> seen_ids;
        for (const auto& w : store.all()) {
            CHECK(seen_ids.insert(w.id).second);
        }
        const char* v3_ids[] = {
            "preset-recovery-spin-10", "preset-cadence-drills",
            "preset-progressive-long-ride", "preset-tempo-surges",
            "preset-sweetspot-2x15", "preset-sweetspot-overunders",
            "preset-sweetspot-staircase", "preset-threshold-2x20",
            "preset-threshold-ramps", "preset-vo2-4x4", "preset-vo2-40-20",
            "preset-neuro-sprints", "preset-microbursts",
            "preset-mountain-updown", "preset-low-cadence-grind",
        };
        for (const char* id : v3_ids) CHECK(store.find(id).has_value());
        const char* v4_ids[] = {
            "preset-twin-peaks", "preset-tempo-climbs-3x6",
            "preset-rolling-descents", "preset-staircase-summit",
            "preset-power-climbs",
        };
        for (const char* id : v4_ids) {
            auto w = store.find(id);
            CHECK(w.has_value());
            if (!w) continue;
            CHECK(w->category == caferide::WorkoutCategory::Climb);
            CHECK(!w->description.empty());
            bool has_erg = false, has_sim = false;
            for (const auto& st : w->steps) {
                if (st.mode == caferide::WorkoutStepMode::Sim) has_sim = true;
                else has_erg = true;
            }
            // Only Power Climbs mixes ERG and SIM; the other four are SIM-only.
            CHECK(has_sim);
            CHECK_EQ(has_erg, w->id == "preset-power-climbs");
        }
    }
    auto warm_preset = store.find("preset-warmup");
    CHECK(warm_preset.has_value());
    if (warm_preset) {
        CHECK(warm_preset->category == caferide::WorkoutCategory::Warmup);
        CHECK(warm_preset->difficulty == caferide::WorkoutDifficulty::Easy);
    }
    auto threshold_preset = store.find("preset-threshold");
    CHECK(threshold_preset.has_value());
    if (threshold_preset) {
        CHECK(threshold_preset->category == caferide::WorkoutCategory::Threshold);
        CHECK(threshold_preset->difficulty == caferide::WorkoutDifficulty::Hard);
    }
    auto sweet_preset = store.find("preset-sweetspot");
    CHECK(sweet_preset.has_value());
    if (sweet_preset) {
        CHECK(sweet_preset->category == caferide::WorkoutCategory::SweetSpot);
        // Stored difficulty matches the stricter 200 W reference label.
        CHECK(sweet_preset->difficulty == caferide::WorkoutDifficulty::Hard);
    }
    auto mixed_preset = store.find("preset-mixed-race");
    CHECK(mixed_preset.has_value());
    if (mixed_preset) {
        CHECK(mixed_preset->category == caferide::WorkoutCategory::Mixed);
        CHECK(mixed_preset->difficulty == caferide::WorkoutDifficulty::Hard);
    }
    auto alpine_preset = store.find("preset-alpine-climb");
    CHECK(alpine_preset.has_value());
    if (alpine_preset) {
        CHECK(alpine_preset->category == caferide::WorkoutCategory::Climb);
        CHECK(alpine_preset->difficulty == caferide::WorkoutDifficulty::Extreme);
    }
    auto vo2_long_preset = store.find("preset-vo2-long");
    CHECK(vo2_long_preset.has_value());
    if (vo2_long_preset) {
        CHECK(vo2_long_preset->difficulty == caferide::WorkoutDifficulty::Extreme);
    }
    auto end_preset = store.find("preset-endurance");
    CHECK(end_preset.has_value());
    if (end_preset) {
        CHECK(end_preset->difficulty == caferide::WorkoutDifficulty::Hard);
    }
    // Stored v4 climb difficulties match the effective tier at the 200 W reference.
    struct V4Expectation {
        const char* id;
        caferide::WorkoutDifficulty difficulty;
    };
    const V4Expectation v4_expectations[] = {
        {"preset-twin-peaks", caferide::WorkoutDifficulty::Hard},
        {"preset-tempo-climbs-3x6", caferide::WorkoutDifficulty::Moderate},
        {"preset-rolling-descents", caferide::WorkoutDifficulty::Moderate},
        {"preset-staircase-summit", caferide::WorkoutDifficulty::Hard},
        {"preset-power-climbs", caferide::WorkoutDifficulty::Hard},
    };
    for (const auto& expected : v4_expectations) {
        auto w = store.find(expected.id);
        CHECK(w.has_value());
        if (w) CHECK(w->difficulty == expected.difficulty);
    }

    // Create assigns an id and persists (default metadata when omitted).
    std::vector<caferide::WorkoutStep> steps = {{"Warm", 60, 100, 150, 90}};
    auto created = store.create("My Test", steps);
    CHECK(!created.id.empty());
    CHECK(created.category == caferide::WorkoutCategory::General);
    CHECK(created.difficulty == caferide::WorkoutDifficulty::Moderate);
    CHECK(created.description.empty());
    CHECK(store.find(created.id).has_value());
    CHECK_EQ(store.all().size(), 39);

    // Reload from disk: created workout and presets are there.
    caferide::WorkoutStore store2(path.string());
    store2.load();
    auto found = store2.find(created.id);
    CHECK(found.has_value());
    if (found) {
        CHECK(found->name == "My Test");
        CHECK_EQ(found->steps.size(), 1);
        CHECK_EQ(found->steps[0].start_power_w, 100);
        CHECK_EQ(found->steps[0].end_power_w, 150);
        CHECK_EQ(found->steps[0].target_cadence_rpm, 90);
        CHECK(found->category == caferide::WorkoutCategory::General);
        CHECK(found->difficulty == caferide::WorkoutDifficulty::Moderate);
    }
    CHECK(store2.find("preset-threshold").has_value());
    auto reloaded_sweet = store2.find("preset-sweetspot");
    CHECK(reloaded_sweet.has_value());
    if (reloaded_sweet) {
        CHECK(reloaded_sweet->category == caferide::WorkoutCategory::SweetSpot);
        CHECK(reloaded_sweet->difficulty == caferide::WorkoutDifficulty::Hard);
        CHECK(!reloaded_sweet->description.empty());
    }

    // Update persists metadata (category, difficulty, description).
    CHECK(store2.update(created.id, "Renamed", {{"Only", 30, 50, 50, 0}},
                        caferide::WorkoutCategory::Tempo,
                        caferide::WorkoutDifficulty::Easy,
                        "Easy tempo spin"));
    caferide::WorkoutStore store3(path.string());
    store3.load();
    auto renamed = store3.find(created.id);
    CHECK(renamed.has_value());
    if (renamed) {
        CHECK(renamed->name == "Renamed");
        CHECK_EQ(renamed->steps.size(), 1);
        CHECK_EQ(renamed->steps[0].duration_s, 30);
        CHECK(renamed->category == caferide::WorkoutCategory::Tempo);
        CHECK(renamed->difficulty == caferide::WorkoutDifficulty::Easy);
        CHECK(renamed->description == "Easy tempo spin");
    }

    // Delete persists; deleting a preset doesn't re-seed it on reload.
    CHECK(store3.remove(created.id));
    CHECK(store3.remove("preset-warmup"));
    caferide::WorkoutStore store4(path.string());
    store4.load();
    CHECK(!store4.find(created.id).has_value());
    CHECK(!store4.find("preset-warmup").has_value());

    // Mixed ERG/SIM steps round-trip through the store (S2 lines).
    {
        const fs::path mixed_path = dir / "mixed";
        caferide::WorkoutStore ms(mixed_path.string());
        ms.load();
        std::vector<caferide::WorkoutStep> mixed = {
            {"Erg", 60, 100, 150, 90},
            {"Sim", 120, 0, 0, 0, caferide::WorkoutStepMode::Sim, -250, 425},
        };
        auto mw = ms.create("Mixed Store", mixed);
        caferide::WorkoutStore ms2(mixed_path.string());
        ms2.load();
        auto found_mixed = ms2.find(mw.id);
        CHECK(found_mixed.has_value());
        if (found_mixed) {
            CHECK_EQ(found_mixed->steps.size(), 2);
            CHECK(found_mixed->steps[0].mode == caferide::WorkoutStepMode::Erg);
            CHECK_EQ(found_mixed->steps[0].start_power_w, 100);
            CHECK_EQ(found_mixed->steps[0].end_power_w, 150);
            CHECK_EQ(found_mixed->steps[0].start_grade_centi_pct, 0);
            CHECK(found_mixed->steps[1].mode == caferide::WorkoutStepMode::Sim);
            CHECK_EQ(found_mixed->steps[1].start_grade_centi_pct, -250);
            CHECK_EQ(found_mixed->steps[1].end_grade_centi_pct, 425);
        }
    }

    // Legacy ERG-only files (S lines without mode/grade fields, W lines without
    // classification fields) load as ERG with safe General / Moderate defaults.
    {
        const fs::path legacy_path = dir / "legacy";
        {
            std::ofstream out(legacy_path);
            out << "W|w1|Legacy\n";
            out << "S|60|100|150|90|Warm\n";
            out << "S|30|150|150|0|Easy\n";
            out << "W|w2|Odd Metadata|99|99|Still here\n";
            out << "S|30|100|100|0|Spin\n";
        }
        caferide::WorkoutStore ls(legacy_path.string());
        ls.load();
        auto lw = ls.find("w1");
        CHECK(lw.has_value());
        if (lw) {
            CHECK(lw->name == "Legacy");
            CHECK(lw->category == caferide::WorkoutCategory::General);
            CHECK(lw->difficulty == caferide::WorkoutDifficulty::Moderate);
            CHECK(lw->description.empty());
            CHECK_EQ(lw->steps.size(), 2);
            if (lw->steps.size() == 2) {
                CHECK(lw->steps[0].mode == caferide::WorkoutStepMode::Erg);
                CHECK_EQ(lw->steps[0].duration_s, 60);
                CHECK_EQ(lw->steps[0].start_power_w, 100);
                CHECK_EQ(lw->steps[0].end_power_w, 150);
                CHECK_EQ(lw->steps[0].target_cadence_rpm, 90);
                CHECK_EQ(lw->steps[0].start_grade_centi_pct, 0);
                CHECK_EQ(lw->steps[0].end_grade_centi_pct, 0);
                CHECK(lw->steps[0].label == "Warm");
                CHECK(lw->steps[1].mode == caferide::WorkoutStepMode::Erg);
                CHECK_EQ(lw->steps[1].start_power_w, 150);
                CHECK(lw->steps[1].label == "Easy");
            }
        }
        // Out-of-range category/difficulty fall back to defaults; description kept.
        auto odd = ls.find("w2");
        CHECK(odd.has_value());
        if (odd) {
            CHECK(odd->category == caferide::WorkoutCategory::General);
            CHECK(odd->difficulty == caferide::WorkoutDifficulty::Moderate);
            CHECK(odd->description == "Still here");
        }
    }

    // Old starter-library files (v1, no V line) migrate once to the expanded
    // sample catalog while preserving custom workouts, keeping legacy preset
    // steps, and not resurrecting deleted legacy presets.
    {
        const fs::path old_path = dir / "v1";
        {
            std::ofstream out(old_path);
            out << "W|preset-warmup|Warm Up\n";
            out << "S|120|75|75|80|Easy spin\n";
            out << "S|180|75|150|90|Build\n";
            // preset-threshold was deleted by the rider: must stay deleted.
            out << "W|preset-sweetspot|Sweet Spot\n";
            out << "S|300|100|150|85|Warm up\n";
            out << "S|480|175|175|85|Sweet spot\n";
            out << "W|w7|My Custom\n";
            out << "S|600|150|150|85|Steady custom\n";
        }
        caferide::WorkoutStore v1(old_path.string());
        v1.load();
        // 2 surviving legacy presets + 15 v2 + 15 v3 + 5 v4 + 1 custom.
        CHECK_EQ(v1.all().size(), 38);
        CHECK(!v1.find("preset-threshold").has_value());
        CHECK(v1.find("Warm Up") == std::nullopt);
        auto warm = v1.find("preset-warmup");
        CHECK(warm.has_value());
        if (warm) {
            CHECK_EQ(warm->steps.size(), 2);
            CHECK(warm->category == caferide::WorkoutCategory::Warmup);
            CHECK(warm->difficulty == caferide::WorkoutDifficulty::Easy);
            CHECK(!warm->description.empty());
        }
        auto sweet = v1.find("preset-sweetspot");
        CHECK(sweet.has_value());
        if (sweet) {
            CHECK(sweet->category == caferide::WorkoutCategory::SweetSpot);
            CHECK(sweet->difficulty == caferide::WorkoutDifficulty::Hard);
            CHECK(!sweet->description.empty());
        }
        // Presets from all newer seed versions were added.
        CHECK(v1.find("preset-sprint").has_value());
        CHECK(v1.find("preset-alpine-climb").has_value());
        CHECK(v1.find("preset-progressive-long-ride").has_value());
        CHECK(v1.find("preset-low-cadence-grind").has_value());
        CHECK(v1.find("preset-twin-peaks").has_value());
        CHECK(v1.find("preset-power-climbs").has_value());
        auto custom = v1.find("w7");
        CHECK(custom.has_value());
        if (custom) CHECK(custom->name == "My Custom");
        // A one-time V|4 marker was written.
        {
            std::ifstream check_in(old_path);
            std::string first;
            std::getline(check_in, first);
            CHECK(first == "V|4");
        }
        // Deleting a newly migrated preset persists on reload (no re-seed).
        CHECK(v1.remove("preset-sprint"));
        caferide::WorkoutStore v1b(old_path.string());
        v1b.load();
        CHECK_EQ(v1b.all().size(), 37);
        CHECK(!v1b.find("preset-sprint").has_value());
        CHECK(v1b.find("preset-threshold").has_value() == false);
        CHECK(v1b.find("preset-twin-peaks").has_value());
        // Creating a custom workout after migration still gets a unique wN id.
        auto fresh = v1b.create("After Migration", {{"Spin", 60, 90, 90, 85}});
        CHECK(fresh.id != "w7");
        CHECK(v1b.find(fresh.id).has_value());
    }

    // Already-migrated v2 libraries (18-preset catalog, V|2 header) gain ONLY
    // the seed-v3 and seed-v4 presets: deleted v2 presets stay deleted, custom
    // workouts and edited preset metadata/steps are preserved, and V|4 is
    // written.
    {
        const fs::path v2_path = dir / "v2";
        {
            std::ofstream out(v2_path);
            out << "V|2\n";
            // Rider-edited v2 preset (name, difficulty, description, steps).
            out << "W|preset-opener|My Opener|10|3|Rider edited opener\n";
            out << "S2|300|100|150|85|0|0|0|Warm up\n";
            // Untouched v2 preset.
            out << "W|preset-recovery|Active Recovery Spin|2|0|A gentle twenty-minute spin to flush the legs and recover between hard days.\n";
            out << "S2|180|85|105|85|0|0|0|Settle in\n";
            out << "S2|840|105|110|85|0|0|0|Easy spin\n";
            out << "S2|180|105|80|80|0|0|0|Wind down\n";
            // preset-sprint and preset-alpine-climb (both v2) were deleted.
            out << "W|w5|Custom v2 Ride|0|1|\n";
            out << "S2|600|150|150|85|0|0|0|Steady\n";
        }
        caferide::WorkoutStore v2(v2_path.string());
        v2.load();
        // 3 existing entries + 15 new v3 presets + 5 new v4 presets; deleted
        // v2 presets stay gone.
        CHECK_EQ(v2.all().size(), 23);
        CHECK(!v2.find("preset-sprint").has_value());
        CHECK(!v2.find("preset-alpine-climb").has_value());
        CHECK(!v2.find("preset-threshold").has_value());
        auto opener = v2.find("preset-opener");
        CHECK(opener.has_value());
        if (opener) {
            CHECK(opener->name == "My Opener");
            CHECK(opener->category == caferide::WorkoutCategory::Warmup);
            CHECK(opener->difficulty == caferide::WorkoutDifficulty::Extreme);
            CHECK(opener->description == "Rider edited opener");
            CHECK_EQ(opener->steps.size(), 1);
            if (opener->steps.size() == 1) {
                CHECK(opener->steps[0].label == "Warm up");
                CHECK_EQ(opener->steps[0].start_power_w, 100);
                CHECK_EQ(opener->steps[0].end_power_w, 150);
            }
        }
        auto recovery = v2.find("preset-recovery");
        CHECK(recovery.has_value());
        if (recovery) {
            CHECK(recovery->name == "Active Recovery Spin");
            CHECK(recovery->category == caferide::WorkoutCategory::Recovery);
            CHECK(recovery->difficulty == caferide::WorkoutDifficulty::Easy);
            CHECK_EQ(recovery->steps.size(), 3);
        }
        // All 15 v3 presets arrive.
        CHECK(v2.find("preset-recovery-spin-10").has_value());
        CHECK(v2.find("preset-cadence-drills").has_value());
        CHECK(v2.find("preset-progressive-long-ride").has_value());
        CHECK(v2.find("preset-tempo-surges").has_value());
        CHECK(v2.find("preset-sweetspot-2x15").has_value());
        CHECK(v2.find("preset-sweetspot-staircase").has_value());
        CHECK(v2.find("preset-threshold-2x20").has_value());
        CHECK(v2.find("preset-vo2-4x4").has_value());
        CHECK(v2.find("preset-microbursts").has_value());
        CHECK(v2.find("preset-mountain-updown").has_value());
        CHECK(v2.find("preset-low-cadence-grind").has_value());
        // All 5 v4 presets arrive too.
        CHECK(v2.find("preset-twin-peaks").has_value());
        CHECK(v2.find("preset-tempo-climbs-3x6").has_value());
        CHECK(v2.find("preset-rolling-descents").has_value());
        CHECK(v2.find("preset-staircase-summit").has_value());
        CHECK(v2.find("preset-power-climbs").has_value());
        auto custom = v2.find("w5");
        CHECK(custom.has_value());
        if (custom) CHECK(custom->name == "Custom v2 Ride");
        {
            std::ifstream check_in(v2_path);
            std::string first;
            std::getline(check_in, first);
            CHECK(first == "V|4");
        }
        // Deleting a migrated v3 preset persists on reload; deleted v2 presets
        // stay deleted and are never re-seeded.
        CHECK(v2.remove("preset-vo2-4x4"));
        caferide::WorkoutStore v3(v2_path.string());
        v3.load();
        CHECK_EQ(v3.all().size(), 22);
        CHECK(!v3.find("preset-vo2-4x4").has_value());
        CHECK(!v3.find("preset-sprint").has_value());
        CHECK(!v3.find("preset-alpine-climb").has_value());
        CHECK(v3.find("preset-threshold-2x20").has_value());
        CHECK(v3.find("preset-twin-peaks").has_value());
        // Current V|4 files never re-seed deleted presets on later loads.
        CHECK(v3.remove("preset-recovery-spin-10"));
        caferide::WorkoutStore v3b(v2_path.string());
        v3b.load();
        CHECK_EQ(v3b.all().size(), 21);
        CHECK(!v3b.find("preset-recovery-spin-10").has_value());
        CHECK(!v3b.find("preset-vo2-4x4").has_value());
        CHECK(!v3b.find("preset-sprint").has_value());
        CHECK(v3b.find("preset-opener").has_value());
        CHECK(v3b.find("preset-staircase-summit").has_value());
    }

    // Already-migrated v3 libraries (33-preset catalog, V|3 header) gain ONLY
    // the five seed-v4 gradient presets: deleted v2/v3 presets stay deleted,
    // edits and custom workouts are preserved, and V|4 is written.
    {
        const fs::path v3_path = dir / "v3";
        {
            std::ofstream out(v3_path);
            out << "V|3\n";
            // Rider-edited v3 summit preset (name, difficulty, description, steps).
            out << "W|preset-mountain-updown|My Mountain|8|3|Rider edited mountain\n";
            out << "S2|300|120|150|85|0|0|0|Rider warm up\n";
            out << "S2|600|0|0|75|1|400|900|Rider summit\n";
            // Untouched v3 mixed preset stays exactly as saved.
            out << "W|preset-low-cadence-grind|Low-Cadence Grind|8|2|Three mixed ERG and SIM big-gear blocks: low-cadence ERG grinds into steep SIM pitches with easy spins.\n";
            out << "S2|360|175|175|55|0|0|0|Big-gear grind\n";
            // preset-sprint (v2), preset-rolling-hills (v2) and preset-vo2-4x4
            // (v3) were deleted by the rider: all must stay deleted.
            out << "W|w9|Custom v3 Ride|0|1|\n";
            out << "S2|600|150|150|85|0|0|0|Steady\n";
        }
        caferide::WorkoutStore v3(v3_path.string());
        v3.load();
        // 3 existing entries + 5 new v4 presets; deleted v2/v3 presets stay gone.
        CHECK_EQ(v3.all().size(), 8);
        CHECK(!v3.find("preset-sprint").has_value());
        CHECK(!v3.find("preset-rolling-hills").has_value());
        CHECK(!v3.find("preset-vo2-4x4").has_value());
        auto mountain = v3.find("preset-mountain-updown");
        CHECK(mountain.has_value());
        if (mountain) {
            CHECK(mountain->name == "My Mountain");
            CHECK(mountain->category == caferide::WorkoutCategory::Climb);
            CHECK(mountain->difficulty == caferide::WorkoutDifficulty::Extreme);
            CHECK(mountain->description == "Rider edited mountain");
            CHECK_EQ(mountain->steps.size(), 2);
            if (mountain->steps.size() == 2) {
                CHECK(mountain->steps[0].label == "Rider warm up");
                CHECK_EQ(mountain->steps[0].start_power_w, 120);
                CHECK(mountain->steps[1].mode == caferide::WorkoutStepMode::Sim);
                CHECK_EQ(mountain->steps[1].start_grade_centi_pct, 400);
                CHECK_EQ(mountain->steps[1].end_grade_centi_pct, 900);
            }
        }
        auto grind = v3.find("preset-low-cadence-grind");
        CHECK(grind.has_value());
        if (grind) {
            CHECK(grind->name == "Low-Cadence Grind");
            CHECK(grind->category == caferide::WorkoutCategory::Climb);
            CHECK(grind->difficulty == caferide::WorkoutDifficulty::Hard);
            CHECK_EQ(grind->steps.size(), 1);
            if (grind->steps.size() == 1) CHECK_EQ(grind->steps[0].target_cadence_rpm, 55);
        }
        auto custom = v3.find("w9");
        CHECK(custom.has_value());
        if (custom) CHECK(custom->name == "Custom v3 Ride");
        // All 5 v4 presets arrive.
        CHECK(v3.find("preset-twin-peaks").has_value());
        CHECK(v3.find("preset-tempo-climbs-3x6").has_value());
        CHECK(v3.find("preset-rolling-descents").has_value());
        CHECK(v3.find("preset-staircase-summit").has_value());
        CHECK(v3.find("preset-power-climbs").has_value());
        {
            std::ifstream check_in(v3_path);
            std::string first;
            std::getline(check_in, first);
            CHECK(first == "V|4");
        }
        // Deleting a newly migrated v4 preset persists on reload, while the
        // deleted v2/v3 presets stay deleted and edits/custom rows survive.
        CHECK(v3.remove("preset-twin-peaks"));
        caferide::WorkoutStore v3b(v3_path.string());
        v3b.load();
        CHECK_EQ(v3b.all().size(), 7);
        CHECK(!v3b.find("preset-twin-peaks").has_value());
        CHECK(v3b.find("preset-tempo-climbs-3x6").has_value());
        CHECK(v3b.find("preset-power-climbs").has_value());
        CHECK(!v3b.find("preset-sprint").has_value());
        CHECK(!v3b.find("preset-rolling-hills").has_value());
        CHECK(!v3b.find("preset-vo2-4x4").has_value());
        auto mountain_after = v3b.find("preset-mountain-updown");
        CHECK(mountain_after.has_value());
        if (mountain_after) CHECK(mountain_after->name == "My Mountain");
        // Removing a v3 preset after migration also sticks on later loads.
        CHECK(v3b.remove("preset-mountain-updown"));
        caferide::WorkoutStore v3c(v3_path.string());
        v3c.load();
        CHECK_EQ(v3c.all().size(), 6);
        CHECK(!v3c.find("preset-mountain-updown").has_value());
        CHECK(!v3c.find("preset-twin-peaks").has_value());
        CHECK(v3c.find("preset-power-climbs").has_value());
    }

    // Current v4 files are never re-seeded: deleted or edited v4 presets and
    // custom rows survive untouched and the V|4 header is kept.
    {
        const fs::path v4_path = dir / "v4";
        {
            std::ofstream out(v4_path);
            out << "V|4\n";
            out << "W|w11|My v4 Ride|0|1|\n";
            out << "S2|300|100|100|85|0|0|0|Spin\n";
            out << "W|preset-power-climbs|Power Climbs|8|2|Rider kept power climbs\n";
            out << "S2|180|0|0|78|1|300|600|Gradient pitch\n";
        }
        caferide::WorkoutStore v4(v4_path.string());
        v4.load();
        CHECK_EQ(v4.all().size(), 2);
        CHECK(v4.find("w11").has_value());
        CHECK(!v4.find("preset-warmup").has_value());
        CHECK(!v4.find("preset-twin-peaks").has_value());
        auto kept = v4.find("preset-power-climbs");
        CHECK(kept.has_value());
        if (kept) {
            CHECK(kept->description == "Rider kept power climbs");
            CHECK_EQ(kept->steps.size(), 1);
        }
        {
            std::ifstream check_in(v4_path);
            std::string first;
            std::getline(check_in, first);
            CHECK(first == "V|4");
        }
    }

    std::error_code ec;
    fs::remove_all(dir, ec);
}

} // namespace

int main() {
    test_protocol();
    test_protocol_reader();
    test_generated_protocol();
    test_parsers();
    test_ftms_codec();
    test_control_point();
    test_mock_trainer_sim();
    test_trainer_mode_switching();
    test_sensor_cache();
    test_cadence_source_precedence();
    test_device_registry();
    test_workout_runner();
    test_workout_mixed();
    test_workout_protocol();
    test_workout_store();

    std::printf("\n%d checks, %d failures\n", checks, failures);
    return failures == 0 ? 0 : 1;
}
