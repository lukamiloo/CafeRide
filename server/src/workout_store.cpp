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

WorkoutStep erg(const char* label, int duration_s, int start_w, int end_w,
                int cadence_rpm) {
    WorkoutStep st;
    st.label = label;
    st.duration_s = duration_s;
    st.start_power_w = start_w;
    st.end_power_w = end_w;
    st.target_cadence_rpm = cadence_rpm;
    st.mode = WorkoutStepMode::Erg;
    return st;
}

WorkoutStep sim(const char* label, int duration_s, int start_grade_centi_pct,
                int end_grade_centi_pct, int cadence_rpm) {
    WorkoutStep st;
    st.label = label;
    st.duration_s = duration_s;
    st.start_power_w = 0;
    st.end_power_w = 0;
    st.target_cadence_rpm = cadence_rpm;
    st.mode = WorkoutStepMode::Sim;
    st.start_grade_centi_pct = start_grade_centi_pct;
    st.end_grade_centi_pct = end_grade_centi_pct;
    return st;
}

Workout preset(const char* id, const char* name, WorkoutCategory category,
               WorkoutDifficulty difficulty, const char* description,
               std::vector<WorkoutStep> steps) {
    Workout w;
    w.id = id;
    w.name = name;
    w.category = category;
    w.difficulty = difficulty;
    w.description = description;
    w.steps = std::move(steps);
    return w;
}

// Repeat `count` copies of the given steps (for interval sets).
void append_repeated(std::vector<WorkoutStep>& out,
                     const std::vector<WorkoutStep>& block, int count) {
    for (int i = 0; i < count; ++i) {
        out.insert(out.end(), block.begin(), block.end());
    }
}

// Seed version persisted at the top of the library file. Version 1 is the
// original implicit library (the three starter presets: Warm Up, 2x10
// Threshold, Sweet Spot) written before the broader sample catalog existed.
// Version 2 adds the expanded classified sample catalog. Migration is
// one-time: on load, a v1 file gains the new v2 presets while preserving
// custom workouts and respecting previously deleted legacy presets; after
// saving V|2, deleting any preset stays deleted on future loads.
constexpr int kWorkoutSeedVersion = 2;

bool is_legacy_v1_preset(const std::string& id) {
    return id == "preset-warmup" || id == "preset-threshold" ||
           id == "preset-sweetspot";
}

// Seeded sample library at sensible fixed watts for the default 200 W FTP.
// Every preset must pass validate_workout() (checked in server/tests).
std::vector<Workout> presets() {
    using C = WorkoutCategory;
    using D = WorkoutDifficulty;
    const auto E = [](const char* label, int dur, int start_w, int end_w, int cad) {
        return erg(label, dur, start_w, end_w, cad);
    };
    const auto S = [](const char* label, int dur, int start_g, int end_g, int cad) {
        return sim(label, dur, start_g, end_g, cad);
    };

    std::vector<Workout> out;

    // ---- Warm-up / opener ----
    out.push_back(preset(
        "preset-warmup", "Warm Up", C::Warmup, D::Easy,
        "Short opener to loosen your legs and lift your heart rate before the main set.",
        {
            E("Easy spin", 120, 75, 75, 80),
            E("Build", 180, 75, 150, 90),
        }));

    out.push_back(preset(
        "preset-opener", "Race Day Opener", C::Warmup, D::Moderate,
        "An eighteen-minute pre-race primer with a few short efforts to open the legs without leaving a mark.",
        {
            E("Warm up", 300, 100, 150, 85),
            E("Tempo opener", 120, 175, 175, 90),
            E("Recover", 180, 110, 110, 80),
            E("Threshold opener", 120, 200, 200, 95),
            E("Opener surge", 30, 260, 260, 100),
            E("Recover", 120, 110, 110, 80),
            E("Spin down", 240, 110, 80, 80),
        }));

    // ---- Recovery ----
    out.push_back(preset(
        "preset-recovery", "Active Recovery Spin", C::Recovery, D::Easy,
        "A gentle twenty-minute spin to flush the legs and recover between hard days.",
        {
            E("Settle in", 180, 85, 105, 85),
            E("Easy spin", 840, 105, 110, 85),
            E("Wind down", 180, 105, 80, 80),
        }));

    // ---- Base / endurance ----
    out.push_back(preset(
        "preset-endurance", "Zone 2 Endurance", C::Base, D::Moderate,
        "Steady aerobic base with a cadence lift in the middle to build endurance and efficient pedalling.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Endurance", 1800, 145, 145, 88),
            E("Cadence lift", 600, 145, 140, 96),
            E("Endurance", 900, 140, 140, 88),
            E("Cool down", 240, 125, 90, 80),
        }));

    out.push_back(preset(
        "preset-long-ride", "Long Ride 90", C::Base, D::Moderate,
        "A ninety-minute aerobic ride with a tempo block and a building finish to grow your endurance engine.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Endurance", 1800, 145, 145, 85),
            E("Tempo", 600, 165, 165, 88),
            E("Endurance", 1800, 145, 145, 88),
            E("Build", 600, 150, 160, 90),
            E("Cool down", 300, 120, 80, 80),
        }));

    // ---- Tempo ----
    out.push_back(preset(
        "preset-tempo", "Tempo Cruise", C::Tempo, D::Moderate,
        "Three ten-minute tempo blocks to build aerobic power and muscular endurance at a controlled effort.",
        {
            E("Warm up", 300, 100, 160, 85),
            E("Tempo", 600, 170, 170, 88),
            E("Recover", 180, 120, 120, 80),
            E("Tempo", 600, 170, 170, 88),
            E("Recover", 180, 120, 120, 80),
            E("Tempo", 600, 170, 170, 88),
            E("Cool down", 300, 115, 80, 80),
        }));

    // ---- Sweet spot ----
    out.push_back(preset(
        "preset-sweetspot", "Sweet Spot", C::SweetSpot, D::Moderate,
        "Three eight-minute blocks just below threshold to build FTP and endurance with less fatigue than all-out work.",
        {
            E("Warm up", 300, 100, 150, 85),
            E("Sweet spot", 480, 175, 175, 85),
            E("Recover", 180, 110, 110, 80),
            E("Sweet spot", 480, 175, 175, 85),
            E("Recover", 180, 110, 110, 80),
            E("Sweet spot", 480, 175, 175, 85),
            E("Recover", 180, 110, 110, 80),
            E("Cool down", 240, 120, 80, 80),
        }));

    // ---- Threshold ----
    out.push_back(preset(
        "preset-threshold", "2x10 Threshold", C::Threshold, D::Hard,
        "Two ten-minute efforts at FTP with a short recovery - the classic way to lift your sustainable power.",
        {
            E("Warm up", 300, 100, 150, 85),
            E("Threshold", 600, 200, 200, 90),
            E("Recover", 120, 100, 100, 80),
            E("Threshold", 600, 200, 200, 90),
            E("Cool down", 300, 120, 80, 80),
        }));

    {
        // 3 sets of 4 x (1 min just above FTP / 2 min just below).
        std::vector<WorkoutStep> steps = {E("Warm up", 360, 100, 165, 85)};
        for (int set = 0; set < 3; ++set) {
            if (set > 0) steps.push_back(E("Set recover", 180, 115, 115, 80));
            for (int rep = 0; rep < 4; ++rep) {
                steps.push_back(E("Over", 60, 215, 215, 95));
                steps.push_back(E("Under", 120, 185, 185, 90));
            }
        }
        steps.push_back(E("Cool down", 240, 115, 80, 80));
        out.push_back(preset(
            "preset-overunders", "Over-Under Threshold", C::Threshold, D::Hard,
            "Surge just above FTP, then settle just below it - teaches your legs to clear lactate on rolling terrain.",
            std::move(steps)));
    }

    out.push_back(preset(
        "preset-ftp-builder", "FTP Builder 3x12", C::Threshold, D::Hard,
        "Three twelve-minute efforts just above FTP to push your threshold ceiling higher.",
        {
            E("Warm up", 420, 100, 160, 85),
            E("Threshold", 720, 205, 205, 92),
            E("Recover", 240, 115, 115, 80),
            E("Threshold", 720, 205, 205, 92),
            E("Recover", 240, 115, 115, 80),
            E("Threshold", 720, 205, 205, 92),
            E("Cool down", 300, 115, 80, 80),
        }));

    // ---- VO2 max ----
    {
        // 2 sets of 10 x (30 s at 260 W / 15 s at 120 W).
        std::vector<WorkoutStep> steps = {
            E("Warm up", 300, 100, 150, 85),
            E("Build", 180, 150, 190, 95),
            E("Settle", 120, 110, 110, 80),
        };
        const std::vector<WorkoutStep> vo2_block = {
            E("VO2 surge", 30, 260, 260, 100),
            E("Breather", 15, 120, 120, 80),
        };
        append_repeated(steps, vo2_block, 10);
        steps.push_back(E("Set recover", 180, 110, 110, 80));
        append_repeated(steps, vo2_block, 10);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        out.push_back(preset(
            "preset-vo2-short", "VO2 Max 30/15s", C::Vo2Max, D::Hard,
            "Short thirty-second VO2 surges with fifteen-second breathers - two sets to raise your aerobic ceiling.",
            std::move(steps)));
    }

    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 170, 85)};
        const std::vector<WorkoutStep> vo2_block = {
            E("VO2 max", 240, 250, 250, 95),
            E("Recover", 180, 115, 115, 80),
        };
        append_repeated(steps, vo2_block, 5);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        out.push_back(preset(
            "preset-vo2-long", "VO2 Max 5x4", C::Vo2Max, D::Hard,
            "Five four-minute efforts at VO2 max with three minutes of easy spinning - the classic aerobic-capacity builder.",
            std::move(steps)));
    }

    // ---- Sprint / anaerobic ----
    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 150, 85)};
        const std::vector<WorkoutStep> sprint_block = {
            E("Sprint", 15, 480, 480, 110),
            E("Recover", 165, 100, 100, 75),
        };
        append_repeated(steps, sprint_block, 6);
        steps.push_back(E("Cool down", 240, 105, 80, 80));
        out.push_back(preset(
            "preset-sprint", "Sprint Starts 6x15s", C::Sprint, D::Hard,
            "Six fifteen-second all-out sprints with full recovery to sharpen your jump and neuromuscular power.",
            std::move(steps)));
    }

    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 165, 85)};
        const std::vector<WorkoutStep> anaerobic_block = {
            E("Anaerobic", 60, 350, 350, 100),
            E("Recover", 150, 110, 110, 80),
        };
        append_repeated(steps, anaerobic_block, 8);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        out.push_back(preset(
            "preset-anaerobic", "Anaerobic Power 8x1", C::Sprint, D::Extreme,
            "Eight one-minute anaerobic efforts at high power with long easy recoveries to build your short-term engine.",
            std::move(steps)));
    }

    // ---- SIM gradient climbs & hills ----
    {
        std::vector<WorkoutStep> steps = {S("Flat start", 240, 0, 50, 85)};
        const std::vector<WorkoutStep> hill_block = {
            S("Climb", 150, 150, 450, 80),
            S("Crest", 90, 450, 100, 80),
            S("Valley", 60, 50, 150, 80),
        };
        append_repeated(steps, hill_block, 5);
        steps.push_back(S("Flat finish", 300, 0, 0, 85));
        out.push_back(preset(
            "preset-rolling-hills", "Rolling Hills", C::Climb, D::Moderate,
            "Rolling SIM gradients up to 4.5% - a varied ride that builds climbing legs without a summit finish.",
            std::move(steps)));
    }

    out.push_back(preset(
        "preset-alpine-climb", "Alpine Climb", C::Climb, D::Hard,
        "A steady SIM climb from 2% foothills to a 10% summit push, then a fast descent - bring your climbing gears.",
        {
            S("Spin in", 300, 0, 200, 85),
            S("Foothills", 600, 200, 500, 78),
            S("Switchbacks", 900, 500, 800, 72),
            S("Summit push", 600, 800, 1000, 66),
            S("Summit crest", 300, 1000, 400, 70),
            S("Descent", 360, 400, -400, 0),
            S("Valley road", 300, -200, 0, 85),
        }));

    {
        std::vector<WorkoutStep> steps = {S("Warm up road", 300, 0, 150, 85)};
        const std::vector<WorkoutStep> hill_block = {
            S("Hill repeat", 90, 500, 800, 75),
            S("Valley spin", 120, 50, 50, 85),
        };
        append_repeated(steps, hill_block, 3);
        steps.push_back(S("Cool down", 180, 0, 0, 85));
        out.push_back(preset(
            "preset-hill-repeats", "Hill Repeats", C::Climb, D::Moderate,
            "Three short SIM hill repeats at 5-8% with easy valley recoveries - a quick, focused climbing hit.",
            std::move(steps)));
    }

    // ---- Mixed ERG + SIM race simulation ----
    out.push_back(preset(
        "preset-mixed-race", "Mixed Race Sim", C::Mixed, D::Hard,
        "A race-day sampler: ERG surges, a SIM climb, a fast descent and a sprint finish for variable terrain.",
        {
            E("Warm up", 300, 100, 150, 85),
            S("Rolling road", 360, 100, 400, 80),
            E("Tempo surge", 240, 180, 180, 90),
            S("Race climb", 420, 400, 700, 72),
            E("Recovery spin", 180, 110, 110, 80),
            E("Threshold push", 300, 205, 205, 92),
            S("Fast descent", 180, -200, 0, 0),
            E("Sprint finish", 30, 380, 380, 105),
            E("Cool down", 240, 110, 80, 80),
        }));

    return out;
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
        // First run: seed the full sample catalog once. If the user deletes
        // them the file still exists with the current seed version, so they
        // do not come back.
        workouts_ = presets();
        save();
        return;
    }

    int seed_version = 1; // legacy files have no V line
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
        if (f[0] == "V" && f.size() >= 2) {
            seed_version = to_int(f[1], 1);
        } else if (f[0] == "W" && f.size() >= 3) {
            flush();
            current = Workout{};
            current.id = f[1];
            current.name = f[2];
            // Optional classification fields (absent in older files -> safe
            // General / Moderate / empty-description defaults).
            if (f.size() >= 4) {
                const int category = to_int(f[3], 0);
                if (is_valid_workout_category(category)) {
                    current.category = static_cast<WorkoutCategory>(category);
                }
            }
            if (f.size() >= 5) {
                const int difficulty = to_int(f[4], 1);
                if (is_valid_workout_difficulty(difficulty)) {
                    current.difficulty =
                        static_cast<WorkoutDifficulty>(difficulty);
                }
            }
            if (f.size() >= 6) current.description = f[5];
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
    in.close();

    // One-time library migration: older files gain the expanded classified
    // sample catalog without resurrecting legacy presets the user deleted.
    if (seed_version < kWorkoutSeedVersion) {
        const auto catalog = presets();
        for (const auto& builtin : catalog) {
            if (is_legacy_v1_preset(builtin.id)) {
                // Keep whatever steps/name the existing entry has, but fill
                // missing classification metadata on untouched legacy rows.
                for (auto& w : workouts_) {
                    if (w.id != builtin.id) continue;
                    if (w.category == WorkoutCategory::General &&
                        w.description.empty()) {
                        w.category = builtin.category;
                        w.difficulty = builtin.difficulty;
                        w.description = builtin.description;
                    }
                    break;
                }
                // A deleted legacy preset stays deleted.
                continue;
            }
            bool present = false;
            for (const auto& w : workouts_) {
                if (w.id == builtin.id) {
                    present = true;
                    break;
                }
            }
            if (!present) workouts_.push_back(builtin);
        }
        save(); // persists V|2 so this migration runs only once
    }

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
    out << "V|" << kWorkoutSeedVersion << "\n";
    for (const auto& w : workouts_) {
        out << "W|" << w.id << "|" << w.name << "|"
            << static_cast<int>(w.category) << "|"
            << static_cast<int>(w.difficulty) << "|" << w.description << "\n";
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
                             const std::vector<WorkoutStep>& steps,
                             WorkoutCategory category,
                             WorkoutDifficulty difficulty,
                             const std::string& description) {
    Workout w;
    do {
        w.id = "w" + std::to_string(next_id_++);
    } while (find(w.id).has_value());
    w.name = name;
    w.steps = steps;
    w.category = category;
    w.difficulty = difficulty;
    w.description = description;
    workouts_.push_back(w);
    save();
    return w;
}

bool WorkoutStore::update(const std::string& id, const std::string& name,
                          const std::vector<WorkoutStep>& steps,
                          WorkoutCategory category,
                          WorkoutDifficulty difficulty,
                          const std::string& description) {
    for (auto& w : workouts_) {
        if (w.id != id) continue;
        w.name = name;
        w.steps = steps;
        w.category = category;
        w.difficulty = difficulty;
        w.description = description;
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
