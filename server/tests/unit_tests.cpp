// Minimal dependency-free unit tests for the pure components: the wire protocol
// builders and the BLE parsers. Run via CTest (`ctest`) or directly.
#include "ble_parsers.hpp"
#include "protocol.hpp"
#include "protocol_reader.hpp"
#include "workout.hpp"
#include "workout_store.hpp"

#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <string>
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

    // TRAINER_STATE: mode:u8 target:i16 control:u8.
    auto state = caferide::build_trainer_state(caferide::TRAINER_MODE_ERG, 150,
                                               caferide::TRAINER_CONTROL_ACQUIRED);
    CHECK_EQ(state[0], 0x06);
    CHECK_EQ(state[1], 4);
    CHECK_EQ(state[3], caferide::TRAINER_MODE_ERG);
    CHECK_EQ(state[4] | (state[5] << 8), 150);
    CHECK_EQ(state[6], caferide::TRAINER_CONTROL_ACQUIRED);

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
        const std::vector<uint8_t> unknown_high = {0x11, 0, 0};
        const std::vector<uint8_t> unknown_ff = {0xFF, 0, 0};
        CHECK(!caferide::parse_frame(unknown_low).has_value());
        CHECK(!caferide::parse_frame(unknown_high).has_value());
        CHECK(!caferide::parse_frame(unknown_ff).has_value());
    }
}

void test_generated_protocol() {
    std::printf("generated protocol\n");
    static_assert(caferide::MSG_SENSOR_DATA == 0x01);
    static_assert(caferide::MSG_WORKOUT_STATE == 0x10);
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
    CHECK_EQ(caferide::ERR_SENSOR_DISCONNECTED, 1);
    CHECK_EQ(caferide::ERR_WORKOUT_ACTIVE, 8);
    CHECK_EQ(caferide::TRAINER_MODE_OFF, 0);
    CHECK_EQ(caferide::TRAINER_MODE_ERG, 1);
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
}

void test_workout_store() {
    namespace fs = std::filesystem;
    const auto stamp = std::chrono::steady_clock::now().time_since_epoch().count();
    const fs::path dir =
        fs::temp_directory_path() / ("caferide-workouts-test-" + std::to_string(stamp));
    const fs::path path = dir / "workouts";

    // First load with no file seeds the starter presets.
    caferide::WorkoutStore store(path.string());
    store.load();
    CHECK(store.all().size() >= 3);
    CHECK(store.find("preset-warmup").has_value());
    CHECK(fs::exists(path));

    // Create assigns an id and persists.
    std::vector<caferide::WorkoutStep> steps = {{"Warm", 60, 100, 150, 90}};
    auto created = store.create("My Test", steps);
    CHECK(!created.id.empty());
    CHECK(store.find(created.id).has_value());
    CHECK_EQ(store.all().size(), 4);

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
    }
    CHECK(store2.find("preset-threshold").has_value());

    // Update.
    CHECK(store2.update(created.id, "Renamed", {{"Only", 30, 50, 50, 0}}));
    caferide::WorkoutStore store3(path.string());
    store3.load();
    auto renamed = store3.find(created.id);
    CHECK(renamed.has_value());
    if (renamed) {
        CHECK(renamed->name == "Renamed");
        CHECK_EQ(renamed->steps.size(), 1);
        CHECK_EQ(renamed->steps[0].duration_s, 30);
    }

    // Delete persists; deleting a preset doesn't re-seed it on reload.
    CHECK(store3.remove(created.id));
    CHECK(store3.remove("preset-warmup"));
    caferide::WorkoutStore store4(path.string());
    store4.load();
    CHECK(!store4.find(created.id).has_value());
    CHECK(!store4.find("preset-warmup").has_value());

    std::error_code ec;
    fs::remove_all(dir, ec);
}

} // namespace

int main() {
    test_protocol();
    test_protocol_reader();
    test_generated_protocol();
    test_parsers();
    test_workout_runner();
    test_workout_store();

    std::printf("\n%d checks, %d failures\n", checks, failures);
    return failures == 0 ? 0 : 1;
}
