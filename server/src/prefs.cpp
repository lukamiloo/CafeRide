#include "prefs.hpp"

#include <cstdlib>
#include <fstream>
#include <sstream>
#include <sys/stat.h>
#include <sys/types.h>

namespace caferide {
namespace {

std::string prefs_dir() {
    const char* home = std::getenv("HOME");
    const std::string base = home ? home : ".";
    return base + "/.caferide";
}

std::string prefs_path() {
    return prefs_dir() + "/prefs";
}

// Parse "key=value" lines into the selection. Unknown keys are ignored.
StoredSelection parse(std::istream& in) {
    StoredSelection sel;
    std::string line;
    while (std::getline(in, line)) {
        const auto eq = line.find('=');
        if (eq == std::string::npos) continue;
        const std::string key = line.substr(0, eq);
        const std::string value = line.substr(eq + 1);
        if (key == "trainer_id") sel.trainer_id = value;
        else if (key == "hr_id") sel.hr_id = value;
        else if (key == "cadence_id") sel.cadence_id = value;
    }
    return sel;
}

} // namespace

StoredSelection load_selection() {
    std::ifstream in(prefs_path());
    if (!in) return {};
    return parse(in);
}

void save_selection(const StoredSelection& selection) {
    // Best-effort: create the directory, then write the file atomically-ish.
    ::mkdir(prefs_dir().c_str(), 0755);

    std::ostringstream out;
    out << "trainer_id=" << selection.trainer_id << "\n";
    out << "hr_id=" << selection.hr_id << "\n";
    out << "cadence_id=" << selection.cadence_id << "\n";

    std::ofstream file(prefs_path());
    if (file) file << out.str();
}

} // namespace caferide
