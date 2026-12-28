#include "cli.hpp"

#include <cstdio>
#include <cstdlib>
#include <string>

namespace caferide {
namespace {

void print_usage(const char* argv0) {
    std::printf(
        "Usage: %s [options] [port]\n"
        "\n"
        "  --port <n>        WebSocket port (default 9002)\n"
        "  --mock            force the mock sensor source (same as --backend mock)\n"
        "  --backend <name>  sensor backend: ble or mock (default auto)\n"
        "  --device <text>   trainer identifier/address substring\n"
        "  --hr <text>       heart-rate strap identifier/address substring\n"
        "  --cadence <text>  cadence sensor identifier/address substring\n"
        "  --scan <seconds>  BLE scan duration (default 5)\n"
#ifdef HAVE_SIMPLEBLE
        "  BLE support:      SimpleBLE (real BLE enabled)\n"
#else
        "  BLE support:      mock-only (SimpleBLE not found at build time)\n"
#endif
        "  -h, --help        this message\n",
        argv0);
}

} // namespace

CliOptions parse_cli(int argc, char** argv) {
    CliOptions options;

    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        auto value = [&](const char* name) -> std::string {
            if (i + 1 >= argc) {
                std::fprintf(stderr, "error: %s needs a value\n", name);
                std::exit(2);
            }
            return argv[++i];
        };

        if (arg == "--mock") {
            options.backend.name = "mock";
        } else if (arg == "--backend") {
            options.backend.name = value("--backend");
        } else if (arg == "--port") {
            const int p = std::atoi(value("--port").c_str());
            if (p > 0 && p < 65536) options.port = static_cast<uint16_t>(p);
        } else if (arg == "--device") {
            options.backend.ble.trainer_id = value("--device");
        } else if (arg == "--hr") {
            options.backend.ble.hr_id = value("--hr");
        } else if (arg == "--cadence") {
            options.backend.ble.cadence_id = value("--cadence");
        } else if (arg == "--scan") {
            const int s = std::atoi(value("--scan").c_str());
            if (s > 0) options.backend.ble.scan_ms = s * 1000;
        } else if (arg == "-h" || arg == "--help") {
            options.show_help = true;
            print_usage(argv[0]);
            return options;
        } else {
            const int p = std::atoi(arg.c_str());
            if (p > 0 && p < 65536) {
                options.port = static_cast<uint16_t>(p);
            } else {
                std::fprintf(stderr, "error: unknown argument %s\n", arg.c_str());
                print_usage(argv[0]);
                std::exit(2);
            }
        }
    }

    return options;
}

} // namespace caferide
