// Command-line parsing. Kept separate so main() stays thin and the options are
// an explicit, self-documenting value type.
#pragma once

#include "backend.hpp"

#include <cstdint>

namespace caferide {

struct CliOptions {
    uint16_t port = 9002;
    BackendOptions backend;
    bool show_help = false;
};

// Parse argv. Prints usage and exits (2) on bad input; on -h/--help sets
// show_help and returns without exiting.
CliOptions parse_cli(int argc, char** argv);

} // namespace caferide
