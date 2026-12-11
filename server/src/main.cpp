// CafeRide server entry point. Thin by design: parse options, construct the
// Application, run it. All orchestration lives in Application + Session.
#include "application.hpp"
#include "cli.hpp"

int main(int argc, char** argv) {
    auto options = caferide::parse_cli(argc, argv);
    if (options.show_help) return 0;

    caferide::Application app(std::move(options));
    return app.run();
}
