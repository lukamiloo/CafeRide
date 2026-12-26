#include "workout_store.hpp"

#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <utility>

namespace caferide {
namespace {

std::string home_dir() {
    const char* home = std::getenv("HOME");
    return home ? home : ".";
}

std::vector<std::string> split_fields(const std::string& line) {
    std::vector<std::string> out;
    size_t start = 0;
    while (true) {
        const auto pos = line.find('|', start);
        if (pos == std::string::npos) {
            out.push_back(line.substr(start));
            break;
        }
        out.push_back(line.substr(start, pos - start));
        start = pos + 1;
    }
    return out;
}

int to_int(const std::string& s, int fallback = 0) {
    try {
        return std::stoi(s);
    } catch (...) {
        return fallback;
    }
}

std::vector<Workout> presets() {
    return {
        {"preset-warmup",
         "Warm Up",
         {
             {"Easy spin", 120, 75, 75, 80},
             {"Build", 180, 75, 150, 90},
         }},
        {"preset-threshold",
         "2x10 Threshold",
         {
             {"Warm up", 300, 100, 150, 85},
             {"Threshold", 600, 200, 200, 90},
             {"Recover", 120, 100, 100, 80},
             {"Threshold", 600, 200, 200, 90},
             {"Cool down", 300, 120, 80, 80},
         }},
        {"preset-sweetspot",
         "Sweet Spot",
         {
             {"Warm up", 300, 100, 150, 85},
             {"Sweet spot", 480, 175, 175, 85},
             {"Recover", 180, 110, 110, 80},
             {"Sweet spot", 480, 175, 175, 85},
             {"Recover", 180, 110, 110, 80},
             {"Sweet spot", 480, 175, 175, 85},
             {"Recover", 180, 110, 110, 80},
             {"Cool down", 240, 120, 80, 80},
         }},
    };
}

} // namespace

std::string default_workouts_path() {
    // Test/smoke runs can isolate the library with CAFERIDE_WORKOUTS_FILE.
    const char* override_path = std::getenv("CAFERIDE_WORKOUTS_FILE");
    if (override_path && *override_path) return override_path;
    return home_dir() + "/.caferide/workouts";
}

WorkoutStore::WorkoutStore(std::string path) : path_(std::move(path)) {}

void WorkoutStore::load() {
    workouts_.clear();
    next_id_ = 1;

    std::ifstream in(path_);
    if (!in) {
        // First run: seed starter presets once. If the user deletes them the
        // file still exists, so they do not come back.
        workouts_ = presets();
        save();
        return;
    }

    Workout current;
    bool has_current = false;
    auto flush = [&]() {
        if (has_current && !current.id.empty() && !current.steps.empty()) {
            workouts_.push_back(current);
        }
        current = Workout{};
        has_current = false;
    };

    std::string line;
    while (std::getline(in, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        const auto f = split_fields(line);
        if (f[0] == "W" && f.size() >= 3) {
            flush();
            current = Workout{};
            current.id = f[1];
            current.name = f[2];
            has_current = true;
        } else if (f[0] == "S" && f.size() >= 6 && has_current) {
            // Legacy line: ERG-only step. Loads unchanged with default mode.
            WorkoutStep st;
            st.duration_s = to_int(f[1]);
            st.start_power_w = to_int(f[2]);
            st.end_power_w = to_int(f[3]);
            st.target_cadence_rpm = to_int(f[4]);
            st.label = f[5];
            st.mode = WorkoutStepMode::Erg;
            st.start_grade_centi_pct = 0;
            st.end_grade_centi_pct = 0;
            current.steps.push_back(std::move(st));
        } else if (f[0] == "S2" && f.size() >= 9 && has_current) {
            WorkoutStep st;
            st.duration_s = to_int(f[1]);
            st.start_power_w = to_int(f[2]);
            st.end_power_w = to_int(f[3]);
            st.target_cadence_rpm = to_int(f[4]);
            st.mode = to_int(f[5]) == WORKOUT_STEP_MODE_SIM ? WorkoutStepMode::Sim
                                                             : WorkoutStepMode::Erg;
            st.start_grade_centi_pct = to_int(f[6]);
            st.end_grade_centi_pct = to_int(f[7]);
            st.label = f[8];
            current.steps.push_back(std::move(st));
        }
    }
    flush();

    // Avoid colliding with an existing "wN" id on the next create().
    for (const auto& w : workouts_) {
        if (w.id.size() > 1 && w.id[0] == 'w') {
            const int n = to_int(w.id.substr(1), 0);
            if (n >= next_id_) next_id_ = n + 1;
        }
    }
}

void WorkoutStore::save() const {
    const std::filesystem::path p(path_);
    if (p.has_parent_path()) {
        std::error_code ec;
        std::filesystem::create_directories(p.parent_path(), ec);
    }
    std::ofstream out(path_);
    if (!out) return;
    for (const auto& w : workouts_) {
        out << "W|" << w.id << "|" << w.name << "\n";
        for (const auto& st : w.steps) {
            out << "S2|" << st.duration_s << "|" << st.start_power_w << "|"
                << st.end_power_w << "|" << st.target_cadence_rpm << "|"
                << static_cast<int>(st.mode) << "|" << st.start_grade_centi_pct
                << "|" << st.end_grade_centi_pct << "|" << st.label << "\n";
        }
    }
}

std::optional<Workout> WorkoutStore::find(const std::string& id) const {
    for (const auto& w : workouts_) {
        if (w.id == id) return w;
    }
    return std::nullopt;
}

Workout WorkoutStore::create(const std::string& name,
                             const std::vector<WorkoutStep>& steps) {
    Workout w;
    do {
        w.id = "w" + std::to_string(next_id_++);
    } while (find(w.id).has_value());
    w.name = name;
    w.steps = steps;
    workouts_.push_back(w);
    save();
    return w;
}

bool WorkoutStore::update(const std::string& id, const std::string& name,
                          const std::vector<WorkoutStep>& steps) {
    for (auto& w : workouts_) {
        if (w.id != id) continue;
        w.name = name;
        w.steps = steps;
        save();
        return true;
    }
    return false;
}

bool WorkoutStore::remove(const std::string& id) {
    for (auto it = workouts_.begin(); it != workouts_.end(); ++it) {
        if (it->id == id) {
            workouts_.erase(it);
            save();
            return true;
        }
    }
    return false;
}

} // namespace caferide
