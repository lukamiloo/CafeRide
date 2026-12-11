// CafeRide Phase 2a spike — throwaway SimpleBLE probe.
//
// Purpose: de-risk the real BLE path before touching the backend:
//   1. Can we scan / connect on this machine (macOS TCC permissions)?
//   2. What services + characteristics does the Saris trainer actually expose?
//   3. Does the FTMS control point accept Request Control + Set Target Power?
//   4. What do Indoor Bike Data notifications look like?
//
// This is NOT production code. It is intentionally a single file with no
// dependencies on the CafeRide backend. Delete it once Phase 2b lands.
//
// Build:
//   cmake -S spike -B cmake-build-spike
//   cmake --build cmake-build-spike -j
//   ./cmake-build-spike/ble_spike --list
//   ./cmake-build-spike/ble_spike --id saris --watts 150 --watch 15
//
// On macOS the Bluetooth permission prompt may be attributed to Terminal/iTerm
// (the parent app), not to this binary. If scanning returns nothing, check
// System Settings → Privacy & Security → Bluetooth.

#include <simpleble/SimpleBLE.h>

#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <deque>
#include <iostream>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

using namespace std::chrono_literals;
using SimpleBLE::ByteArray;

namespace {

// ---------------------------------------------------------------- options ---

struct Options {
    bool list_only = false;
    bool read_only = false; // skip the FTMS control-point handshake
    bool selftest = false;
    bool raw = false; // print raw notification bytes
    std::string id_filter;
    int index = -1;
    int watts = 150;
    int scan_seconds = 5;
    int watch_seconds = 10;
};

void print_usage(const char* argv0) {
    std::printf(
        "Usage: %s [options]\n"
        "\n"
        "  --list              scan and print devices, then exit\n"
        "  --id <substring>    connect to the first identifier/address containing this\n"
        "  --index <n>         connect to the n-th scan result (see --list)\n"
        "  --watts <n>         ERG target power (default 150)\n"
        "  --scan <seconds>    scan duration (default 5)\n"
        "  --watch <seconds>   how long to watch notifications (default 10)\n"
        "  --read-only         dump GATT but skip Request Control / Set Target Power\n"
        "  --raw               print raw notification bytes\n"
        "  --selftest          run parser tests on synthetic frames (no BLE)\n"
        "  -h, --help          this message\n",
        argv0);
}

std::optional<Options> parse_args(int argc, char** argv) {
    Options opt;
    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        auto need_value = [&](const char* name) -> const char* {
            if (i + 1 >= argc) {
                std::fprintf(stderr, "error: %s needs a value\n", name);
                std::exit(2);
            }
            return argv[++i];
        };

        if (arg == "--list" || arg == "-l") {
            opt.list_only = true;
        } else if (arg == "--read-only") {
            opt.read_only = true;
        } else if (arg == "--selftest") {
            opt.selftest = true;
        } else if (arg == "--raw") {
            opt.raw = true;
        } else if (arg == "--id") {
            opt.id_filter = need_value("--id");
        } else if (arg == "--index") {
            opt.index = std::atoi(need_value("--index"));
        } else if (arg == "--watts") {
            opt.watts = std::atoi(need_value("--watts"));
        } else if (arg == "--scan") {
            opt.scan_seconds = std::max(1, std::atoi(need_value("--scan")));
        } else if (arg == "--watch") {
            opt.watch_seconds = std::max(0, std::atoi(need_value("--watch")));
        } else if (arg == "-h" || arg == "--help") {
            print_usage(argv[0]);
            return std::nullopt;
        } else {
            std::fprintf(stderr, "error: unknown argument %s\n", arg.c_str());
            print_usage(argv[0]);
            return std::nullopt;
        }
    }
    return opt;
}

// ------------------------------------------------------------------ uuid ----

std::string lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(),
                   [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

// Compare 16-bit UUIDs ("1826") and 128-bit UUIDs without caring about case,
// dashes or the 0x prefix.
bool uuid_eq(const std::string& a, const std::string& b) {
    auto norm = [](std::string s) {
        s = lower(std::move(s));
        if (s.rfind("0x", 0) == 0) s.erase(0, 2);
        s.erase(std::remove(s.begin(), s.end(), '-'), s.end());
        return s;
    };
    std::string na = norm(a), nb = norm(b);
    if (na == nb) return true;
    if (na.size() == 4 && nb.size() == 32) return nb.compare(4, 4, na) == 0;
    if (nb.size() == 4 && na.size() == 32) return na.compare(4, 4, nb) == 0;
    return false;
}

bool is_uuid(const std::string& uuid, const char* short_uuid) {
    return uuid_eq(uuid, short_uuid);
}

// -------------------------------------------------------------- byte utils --

uint16_t le16(const ByteArray& b, size_t off) {
    return static_cast<uint16_t>(b[off]) | (static_cast<uint16_t>(b[off + 1]) << 8);
}

int16_t le16s(const ByteArray& b, size_t off) {
    return static_cast<int16_t>(le16(b, off));
}

uint32_t le24(const ByteArray& b, size_t off) {
    return static_cast<uint32_t>(b[off]) | (static_cast<uint32_t>(b[off + 1]) << 8) |
           (static_cast<uint32_t>(b[off + 2]) << 16);
}

std::string hex(const ByteArray& b) {
    std::string out;
    char buf[4];
    for (size_t i = 0; i < b.size(); ++i) {
        std::snprintf(buf, sizeof(buf), "%02x", b[i]);
        if (i) out += ' ';
        out += buf;
    }
    return out;
}

// ------------------------------------------------------- FTMS parsing ------

struct BikeSample {
    bool has_speed = false;
    double speed_kph = 0;
    bool has_cadence = false;
    double cadence_rpm = 0;
    bool has_distance = false;
    uint32_t distance_m = 0;
    bool has_power = false;
    int16_t power_w = 0;
    bool has_hr = false;
    int hr_bpm = 0;
};

// FTMS Indoor Bike Data (0x2AD2), section 4.2 of the FTMS spec.
// Speed is in km/h with 0.01 resolution, cadence in 0.5 rpm, distance in metres.
std::optional<BikeSample> parse_indoor_bike_data(const ByteArray& b) {
    if (b.size() < 2) return std::nullopt;

    const uint16_t flags = le16(b, 0);
    size_t off = 2;

    auto need = [&](size_t n) { return off + n <= b.size(); };

    BikeSample s;

    // bit0 = More Data: when set, instantaneous speed is NOT present.
    if (!(flags & 0x0001)) {
        if (!need(2)) return std::nullopt;
        s.has_speed = true;
        s.speed_kph = le16(b, off) * 0.01;
        off += 2;
    }
    if (flags & 0x0002) { // average speed
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0004) { // instantaneous cadence
        if (!need(2)) return std::nullopt;
        s.has_cadence = true;
        s.cadence_rpm = le16(b, off) * 0.5;
        off += 2;
    }
    if (flags & 0x0008) { // average cadence
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0010) { // total distance
        if (!need(3)) return std::nullopt;
        s.has_distance = true;
        s.distance_m = le24(b, off);
        off += 3;
    }
    if (flags & 0x0020) { // resistance level
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0040) { // instantaneous power
        if (!need(2)) return std::nullopt;
        s.has_power = true;
        s.power_w = le16s(b, off);
        off += 2;
    }
    if (flags & 0x0080) { // average power
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x0100) { // expended energy: total u16, per hour u16, per minute u8
        if (!need(5)) return std::nullopt;
        off += 5;
    }
    if (flags & 0x0200) { // heart rate
        if (!need(1)) return std::nullopt;
        s.has_hr = true;
        s.hr_bpm = b[off];
        off += 1;
    }
    if (flags & 0x0400) { // metabolic equivalent
        if (!need(1)) return std::nullopt;
        off += 1;
    }
    if (flags & 0x0800) { // elapsed time
        if (!need(2)) return std::nullopt;
        off += 2;
    }
    if (flags & 0x1000) { // remaining time
        if (!need(2)) return std::nullopt;
        off += 2;
    }

    return s;
}

// FTMS Supported Power Range (0x2AD6): int16 min, int16 max, uint16 increment.
void print_power_range(const ByteArray& b) {
    std::printf("    supported power range raw: [%s]\n", hex(b).c_str());
    if (b.size() < 6) {
        std::printf("    supported power range: %zu bytes (too short)\n", b.size());
        return;
    }
    std::printf("    supported power range: min=%d W max=%d W increment=%u W\n",
                le16s(b, 0), le16s(b, 2), le16(b, 4));
}

const char* control_result_name(uint8_t result) {
    switch (result) {
        case 0x01: return "success";
        case 0x02: return "opcode not supported";
        case 0x03: return "invalid parameter";
        case 0x04: return "operation failed";
        case 0x05: return "control not permitted";
        default: return "unknown";
    }
}

void print_control_response(const ByteArray& r) {
    if (r.size() < 3) {
        std::printf("    <- control point: %zu bytes [%s]\n", r.size(), hex(r).c_str());
        return;
    }
    // FTMS response: 0x80, request opcode, result code, [parameters]
    if (r[0] != 0x80) {
        std::printf("    <- control point (not a response): [%s]\n", hex(r).c_str());
        return;
    }
    std::printf("    <- control response: request=0x%02x result=0x%02x (%s)\n",
                r[1], r[2], control_result_name(r[2]));
}

// Control-point responses arrive as indications on a SimpleBLE worker thread.
struct ControlChannel {
    std::mutex m;
    std::condition_variable cv;
    std::deque<ByteArray> responses;

    void push(ByteArray b) {
        {
            std::lock_guard<std::mutex> lock(m);
            responses.push_back(std::move(b));
        }
        cv.notify_all();
    }

    std::optional<ByteArray> wait(std::chrono::milliseconds timeout) {
        std::unique_lock<std::mutex> lock(m);
        if (!cv.wait_for(lock, timeout, [&] { return !responses.empty(); })) {
            return std::nullopt;
        }
        ByteArray b = std::move(responses.front());
        responses.pop_front();
        return b;
    }
};

struct LiveChannel {
    std::mutex m;
    BikeSample latest;
    bool have_sample = false;
    uint64_t count = 0;

    void push(const BikeSample& s) {
        std::lock_guard<std::mutex> lock(m);
        latest = s;
        have_sample = true;
        ++count;
    }
};

// --------------------------------------------------------------- helpers ----

struct CharInfo {
    std::string uuid;
    bool can_read = false;
    bool can_write_request = false;
    bool can_write_command = false;
    bool can_notify = false;
    bool can_indicate = false;
};

std::string caps(SimpleBLE::Characteristic& c) {
    std::string out;
    auto add = [&](const char* name) {
        if (!out.empty()) out += '|';
        out += name;
    };
    if (c.can_read()) add("read");
    if (c.can_write_request()) add("write");
    if (c.can_write_command()) add("write-nr");
    if (c.can_notify()) add("notify");
    if (c.can_indicate()) add("indicate");
    return out.empty() ? "-" : out;
}

std::vector<CharInfo> dump_services(SimpleBLE::Peripheral& p) {
    std::vector<CharInfo> chars;
    auto services = p.services();
    for (auto& svc : services) {
        std::printf("  service %s\n", svc.uuid().c_str());
        for (auto& ch : svc.characteristics()) {
            CharInfo info;
            info.uuid = ch.uuid();
            info.can_read = ch.can_read();
            info.can_write_request = ch.can_write_request();
            info.can_write_command = ch.can_write_command();
            info.can_notify = ch.can_notify();
            info.can_indicate = ch.can_indicate();
            std::printf("    char %-40s [%s]\n", info.uuid.c_str(), caps(ch).c_str());
            chars.push_back(std::move(info));
        }
    }
    return chars;
}

CharInfo* find_char(std::vector<CharInfo>& chars, const char* short_uuid) {
    for (auto& c : chars) {
        if (is_uuid(c.uuid, short_uuid)) return &c;
    }
    return nullptr;
}

// FTMS Control Point writes: prefer Write Request when the characteristic
// advertises it, otherwise Write Without Response.
bool control_write(SimpleBLE::Peripheral& p, const std::string& svc, const std::string& chr,
                   bool use_write_request, const ByteArray& data) {
    if (use_write_request) {
        p.write_request(svc, chr, data);
    } else {
        p.write_command(svc, chr, data);
    }
    return true;
}

bool await_control(ControlChannel& ctl, const char* what) {
    auto resp = ctl.wait(3s);
    if (!resp) {
        std::printf("    !! no control response for %s within 3s (trainer may not implement it)\n",
                    what);
        return false;
    }
    print_control_response(*resp);
    return resp->size() >= 3 && (*resp)[0] == 0x80 && (*resp)[2] == 0x01;
}

// Parser self-test with synthetic frames. Runs without Bluetooth, so it also
// works in CI or on a machine with no permission.
int run_selftest() {
    int failures = 0;
    auto check = [&](bool ok, const char* name) {
        std::printf("  [%s] %s\n", ok ? "PASS" : "FAIL", name);
        if (!ok) ++failures;
    };

    // Speed + cadence + power: flags 0x0044 (bit0 clear => speed present).
    {
        ByteArray b{0x44, 0x00, 0xC4, 0x0B, 0xAA, 0x00, 0xC8, 0x00};
        auto s = parse_indoor_bike_data(b);
        check(s.has_value(), "speed+cadence+power parses");
        check(s && s->has_speed && s->speed_kph > 30.11 && s->speed_kph < 30.13,
              "speed = 30.12 km/h");
        check(s && s->has_cadence && s->cadence_rpm == 85.0, "cadence = 85.0 rpm");
        check(s && s->has_power && s->power_w == 200, "power = 200 W");
    }

    // Cadence + distance + power + HR, no speed: flags 0x0255 (bit0 set =
    // More Data, i.e. no instantaneous speed).
    {
        ByteArray b{0x55, 0x02, 0xA8, 0x00, 0xE8, 0x03, 0x00, 0xFA, 0x00, 0x8E};
        auto s = parse_indoor_bike_data(b);
        check(s.has_value(), "cadence+distance+power+hr parses");
        check(s && !s->has_speed, "speed correctly absent (bit0 set)");
        check(s && s->cadence_rpm == 84.0, "cadence = 84.0 rpm");
        check(s && s->distance_m == 1000, "distance = 1000 m");
        check(s && s->power_w == 250, "power = 250 W");
        check(s && s->hr_bpm == 142, "hr = 142 bpm");
    }

    // More-data frame with no optional fields.
    {
        ByteArray b{0x01, 0x00};
        auto s = parse_indoor_bike_data(b);
        check(s.has_value() && !s->has_speed && !s->has_power, "flags-only frame parses");
    }

    // Truncated frames must be rejected, not read out of bounds.
    {
        ByteArray b{0x44, 0x00, 0xC4};
        check(!parse_indoor_bike_data(b).has_value(), "truncated frame rejected");
        check(!parse_indoor_bike_data(ByteArray{}).has_value(), "empty frame rejected");
    }

    // Power range reader: 0..1500 W in 1 W steps.
    {
        ByteArray b{0x00, 0x00, 0xDC, 0x05, 0x01, 0x00};
        std::printf("  supported power range parse: ");
        print_power_range(b);
        check(le16s(b, 0) == 0 && le16s(b, 2) == 1500 && le16(b, 4) == 1,
              "power range = 0..1500 W step 1");
    }

    std::printf("%s (%d failure%s)\n", failures ? "FAILED" : "OK", failures,
                failures == 1 ? "" : "s");
    return failures ? 1 : 0;
}

} // namespace

int main(int argc, char** argv) {
    std::setvbuf(stdout, nullptr, _IOLBF, 0);

    auto parsed = parse_args(argc, argv);
    if (!parsed) return 1;
    Options opt = *parsed;

    if (opt.selftest) {
        std::printf("Running FTMS parser self-test (no BLE)...\n");
        return run_selftest();
    }

    try {
        auto adapters = SimpleBLE::Adapter::get_adapters();
        if (adapters.empty()) {
            std::fprintf(stderr,
                         "No Bluetooth adapter found.\n"
                         "  - Is Bluetooth on?\n"
                         "  - macOS: System Settings → Privacy & Security → Bluetooth\n"
                         "    (grant permission to Terminal / iTerm / VS Code).\n");
            return 1;
        }

        auto& adapter = adapters.front();
        std::printf("SimpleBLE %s on adapter %s (%s)\n", SimpleBLE::get_simpleble_version().c_str(),
                    adapter.identifier().c_str(), adapter.address().c_str());

        if (!adapter.is_powered()) {
            std::fprintf(stderr,
                         "Bluetooth is reported as not enabled.\n"
                         "  - Turn Bluetooth on, and\n"
                         "  - macOS: allow Bluetooth for Terminal/iTerm/VS Code in\n"
                         "    System Settings → Privacy & Security → Bluetooth.\n"
                         "    (CoreBluetooth also reports 'not enabled' when permission is denied.)\n");
            return 1;
        }

        std::printf("Scanning for %d s...\n", opt.scan_seconds);
        adapter.scan_for(opt.scan_seconds * 1000);
        auto results = adapter.scan_get_results();

        if (results.empty()) {
            std::printf(
                "No BLE devices found. If the trainer is on, it may already be connected to\n"
                "another app (Zwift / phone); disconnect it there and retry.\n");
            return 1;
        }

        std::printf("\nScan results:\n");
        for (size_t i = 0; i < results.size(); ++i) {
            auto& p = results[i];
            std::string advertised;
            bool trainer_like = false;
            bool hr_like = false;
            try {
                for (auto& svc : p.services()) {
                    if (!advertised.empty()) advertised += ',';
                    advertised += svc.uuid();
                    if (is_uuid(svc.uuid(), "1826") || is_uuid(svc.uuid(), "1818") ||
                        is_uuid(svc.uuid(), "1816")) {
                        trainer_like = true;
                    }
                    if (is_uuid(svc.uuid(), "180d")) hr_like = true;
                }
            } catch (const std::exception& e) {
                advertised = std::string("? (") + e.what() + ")";
            }
            const char* tag = trainer_like ? " [trainer]" : (hr_like ? " [hr]" : "");
            std::printf("  [%zu] %-32s addr=%s rssi=%d services=%s%s\n", i,
                        p.identifier().c_str(), p.address().c_str(),
                        static_cast<int>(p.rssi()), advertised.c_str(), tag);
        }

        if (opt.list_only) return 0;

        // Pick a device: explicit index > id substring > first FTMS/CPS/CSC device.
        SimpleBLE::Peripheral* chosen = nullptr;
        size_t chosen_index = 0;

        if (opt.index >= 0) {
            if (static_cast<size_t>(opt.index) >= results.size()) {
                std::fprintf(stderr, "error: --index %d out of range (0..%zu)\n", opt.index,
                             results.size() - 1);
                return 2;
            }
            chosen = &results[static_cast<size_t>(opt.index)];
            chosen_index = static_cast<size_t>(opt.index);
        } else if (!opt.id_filter.empty()) {
            std::string needle = lower(opt.id_filter);
            for (size_t i = 0; i < results.size(); ++i) {
                if (lower(results[i].identifier()).find(needle) != std::string::npos ||
                    lower(results[i].address()).find(needle) != std::string::npos) {
                    chosen = &results[i];
                    chosen_index = i;
                    break;
                }
            }
            if (!chosen) {
                std::fprintf(stderr, "error: no device matched --id \"%s\"\n",
                             opt.id_filter.c_str());
                return 2;
            }
        } else {
            // Prefer a trainer: FTMS, Cycling Power or CSC in the advertisement.
            for (size_t i = 0; i < results.size() && !chosen; ++i) {
                try {
                    for (auto& svc : results[i].services()) {
                        if (is_uuid(svc.uuid(), "1826") || is_uuid(svc.uuid(), "1818") ||
                            is_uuid(svc.uuid(), "1816")) {
                            chosen = &results[i];
                            chosen_index = i;
                            break;
                        }
                    }
                } catch (const std::exception&) {
                    // Advertisement not available; skip.
                }
            }
            if (!chosen) {
                std::fprintf(stderr,
                             "No FTMS/CPS/CSC trainer found in the scan. Re-run with --index or\n"
                             "--id, or use --list to inspect the results.\n");
                return 2;
            }
        }

        auto& peripheral = *chosen;
        std::printf("\nSelected [%zu] %s (%s)\n", chosen_index, peripheral.identifier().c_str(),
                    peripheral.address().c_str());

        // ---------------------------------------------------------- connect --
        bool was_connected = false;
        try {
            was_connected = peripheral.is_connected();
        } catch (const std::exception&) {
        }

        if (!was_connected) {
            std::printf("Connecting...\n");
            peripheral.connect();
        }
        if (!peripheral.is_connected()) {
            std::fprintf(stderr, "error: connect() returned but the device is not connected\n");
            return 1;
        }
        std::printf("Connected (mtu=%u)\n", peripheral.mtu());

        // ------------------------------------------------------------- GATT --
        std::printf("\nGATT database:\n");
        auto chars = dump_services(peripheral);

        // ------------------------------------------------------------- FTMS --
        std::string ftms_svc, bike_data_chr, control_chr;
        bool have_ftms = false;
        for (auto& svc : peripheral.services()) {
            if (is_uuid(svc.uuid(), "1826")) {
                have_ftms = true;
                ftms_svc = svc.uuid();
                for (auto& ch : svc.characteristics()) {
                    if (is_uuid(ch.uuid(), "2ad2")) bike_data_chr = ch.uuid();
                    if (is_uuid(ch.uuid(), "2ad9")) control_chr = ch.uuid();
                }
                break;
            }
        }

        if (!have_ftms) {
            std::printf("\nNo FTMS service (0x1826) — this isn't an FTMS trainer or it needs\n"
                        "a firmware/vendor path. Skipping control test.\n");
            peripheral.disconnect();
            return 3;
        }

        std::printf("\nFTMS detected (service %s)\n", ftms_svc.c_str());

        // Supported Power Range (0x2AD6) is optional but very useful.
        if (auto* range = find_char(chars, "2ad6"); range && range->can_read) {
            try {
                print_power_range(peripheral.read(ftms_svc, range->uuid));
            } catch (const std::exception& e) {
                std::printf("    !! read 0x2AD6 failed: %s\n", e.what());
            }
        } else {
            std::printf("    supported power range (0x2AD6) not present/readable\n");
        }

        // Fitness Machine Feature (0x2ACC): second u32 = target setting features.
        if (auto* feat = find_char(chars, "2acc"); feat && feat->can_read) {
            try {
                auto b = peripheral.read(ftms_svc, feat->uuid);
                std::printf("    fitness machine feature raw: [%s]\n", hex(b).c_str());
                if (b.size() >= 8) {
                    uint32_t target = static_cast<uint32_t>(b[4]) |
                                      (static_cast<uint32_t>(b[5]) << 8) |
                                      (static_cast<uint32_t>(b[6]) << 16) |
                                      (static_cast<uint32_t>(b[7]) << 24);
                    std::printf("    target setting features: 0x%08x (power=%s, resistance=%s)\n",
                                target, (target & (1u << 3)) ? "yes" : "no",
                                (target & (1u << 2)) ? "yes" : "no");
                }
            } catch (const std::exception& e) {
                std::printf("    !! read 0x2ACC failed: %s\n", e.what());
            }
        }

        // Notifications for Indoor Bike Data.
        LiveChannel live;
        bool subscribed = false;
        if (!bike_data_chr.empty()) {
            try {
                peripheral.notify(ftms_svc, bike_data_chr,
                                  [&live, &opt](ByteArray payload) {
                                      if (opt.raw) {
                                          std::printf("    raw: [%s]\n", hex(payload).c_str());
                                      }
                                      auto parsed = parse_indoor_bike_data(payload);
                                      if (parsed) live.push(*parsed);
                                  });
                subscribed = true;
                std::printf("Subscribed to Indoor Bike Data (0x2AD2)\n");
            } catch (const std::exception& e) {
                std::printf("!! subscribe 0x2AD2 failed: %s\n", e.what());
            }
        } else {
            std::printf("!! Indoor Bike Data (0x2AD2) not found\n");
        }

        // ------------------------------------------------ ERG control test --
        if (!opt.read_only && !control_chr.empty()) {
            auto* cp = find_char(chars, "2ad9");
            if (!cp) {
                std::printf("!! Control Point discovered but not in dump; skipping ERG test\n");
            } else {
                std::printf("\nERG control test (target %d W)\n", opt.watts);

                ControlChannel ctl;
                bool use_indicate = cp->can_indicate;
                bool use_notify = cp->can_notify;
                if (use_indicate) {
                    peripheral.indicate(ftms_svc, cp->uuid,
                                        [&ctl](ByteArray payload) { ctl.push(std::move(payload)); });
                } else if (use_notify) {
                    peripheral.notify(ftms_svc, cp->uuid,
                                      [&ctl](ByteArray payload) { ctl.push(std::move(payload)); });
                } else {
                    std::printf("    !! control point has neither indicate nor notify; "
                                "responses cannot be read\n");
                }

                bool use_write_request = cp->can_write_request;
                auto send = [&](const ByteArray& data, const char* what) {
                    try {
                        control_write(peripheral, ftms_svc, cp->uuid, use_write_request, data);
                        return true;
                    } catch (const std::exception& e) {
                        std::printf("    !! write failed for %s: %s\n", what, e.what());
                        return false;
                    }
                };

                // Request Control (opcode 0x00)
                if (send(ByteArray{0x00}, "Request Control")) {
                    std::printf("    -> Request Control (0x00)\n");
                    await_control(ctl, "Request Control");
                }

                // Set Target Power (opcode 0x05 + int16 watts LE)
                if (opt.watts >= 0 && opt.watts <= 32767) {
                    const uint8_t lo = static_cast<uint8_t>(opt.watts & 0xff);
                    const uint8_t hi = static_cast<uint8_t>((opt.watts >> 8) & 0xff);
                    if (send(ByteArray{0x05, lo, hi}, "Set Target Power")) {
                        std::printf("    -> Set Target Power (0x05, %d W)\n", opt.watts);
                        await_control(ctl, "Set Target Power");
                    }
                }
            }
        } else if (opt.read_only) {
            std::printf("\n--read-only: skipping ERG control test\n");
        } else {
            std::printf("\nNo FTMS Control Point (0x2AD9) found; ERG not available.\n");
        }

        // ------------------------------------------------------ watch data ---
        if (subscribed && opt.watch_seconds > 0) {
            std::printf("\nWatching notifications for %d s...\n", opt.watch_seconds);
            uint64_t last_count = 0;
            for (int sec = 1; sec <= opt.watch_seconds; ++sec) {
                std::this_thread::sleep_for(1s);
                std::lock_guard<std::mutex> lock(live.m);
                if (!live.have_sample) {
                    std::printf("  t=%2ds  (no notifications yet)\n", sec);
                    continue;
                }
                if (live.count == last_count) {
                    std::printf("  t=%2ds  (no new frame)\n", sec);
                    continue;
                }
                last_count = live.count;
                const auto& s = live.latest;
                std::printf("  t=%2ds  ", sec);
                if (s.has_power) std::printf("power=%d W  ", s.power_w);
                if (s.has_cadence) std::printf("cadence=%.1f rpm  ", s.cadence_rpm);
                if (s.has_speed) std::printf("speed=%.2f km/h  ", s.speed_kph);
                if (s.has_hr) std::printf("hr=%d bpm  ", s.hr_bpm);
                if (s.has_distance) std::printf("distance=%u m  ", s.distance_m);
                std::printf("\n");
            }
        }

        // --------------------------------------------------------- cleanup ---
        if (!opt.read_only && !control_chr.empty()) {
            try {
                // Reset (opcode 0x01) returns the trainer to idle. Best-effort;
                // some trainers (the Hammer included) may reject it.
                if (auto* cp = find_char(chars, "2ad9"); cp && cp->can_write_request) {
                    peripheral.write_request(ftms_svc, control_chr, ByteArray{0x01});
                } else {
                    peripheral.write_command(ftms_svc, control_chr, ByteArray{0x01});
                }
                std::printf("\nSent FTMS Reset (0x01); releasing trainer.\n");
            } catch (const std::exception& e) {
                std::printf("\nFTMS Reset failed (%s); disconnect will release control.\n", e.what());
            }
        }

        // Unsubscribe before the callback targets (`live`, `ctl`) go out of
        // scope; otherwise a late notification could touch freed state.
        if (!bike_data_chr.empty()) {
            try {
                peripheral.unsubscribe(ftms_svc, bike_data_chr);
            } catch (const std::exception&) {
            }
        }
        if (!control_chr.empty()) {
            try {
                peripheral.unsubscribe(ftms_svc, control_chr);
            } catch (const std::exception&) {
            }
        }

        std::printf("Disconnecting.\n");
        peripheral.disconnect();
        std::printf("Done.\n");
        return 0;
    } catch (const SimpleBLE::Exception::BaseException& e) {
        std::fprintf(stderr, "SimpleBLE error: %s\n", e.what());
        std::fprintf(stderr,
                     "Hints: is the trainer already connected to Zwift/phone? Is Bluetooth on?\n");
        return 1;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "error: %s\n", e.what());
        return 1;
    }
}
