// Minimal dependency-free unit tests for the pure components: the wire protocol
// builders and the BLE parsers. Run via CTest (`ctest`) or directly.
#include "ble_parsers.hpp"
#include "protocol.hpp"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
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

} // namespace

int main() {
    test_protocol();
    test_parsers();

    std::printf("\n%d checks, %d failures\n", checks, failures);
    return failures == 0 ? 0 : 1;
}
