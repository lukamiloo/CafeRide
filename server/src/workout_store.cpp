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

// Seed version persisted at the top of the library file. Version 1 is the
// original implicit library (the three starter presets: Warm Up, 2x10
// Threshold, Sweet Spot) written before the broader sample catalog existed.
// Version 2 added the first expanded classified sample catalog (18 presets).
// Version 3 added the variety catalog (longer ramps, micro-intervals, more SIM
// and mixed sessions). Version 4 adds five more SIM-gradient climb sessions
// (four SIM-only and one mixed ERG+SIM), bringing the catalog to 38 presets.
// Each catalog entry records the seed version that introduced it, so migration
// is version-aware and only appends presets newer than the file's seed version:
//   v1 file -> gains v2 + v3 + v4 presets; untouched legacy v1 rows get missing
//              classification metadata, deleted legacy presets stay deleted
//   v2 file -> gains v3 + v4 presets; deleted v2 presets stay deleted and
//              existing names/steps/metadata are preserved
//   v3 file -> gains only v4 gradient presets; deleted v2/v3 presets stay
//              deleted and edits/custom workouts are preserved
//   v4 file -> no migration; deleted presets are never re-seeded
constexpr int kWorkoutSeedVersion = 4;

struct CatalogPreset {
    Workout workout;
    int introduced_version = 2;
};

CatalogPreset seeded(Workout workout, int introduced_version) {
    return CatalogPreset{std::move(workout), introduced_version};
}

// Repeat `count` copies of the given steps (for interval sets).
void append_repeated(std::vector<WorkoutStep>& out,
                     const std::vector<WorkoutStep>& block, int count) {
    for (int i = 0; i < count; ++i) {
        out.insert(out.end(), block.begin(), block.end());
    }
}

// Seeded sample library at sensible fixed watts for the default 200 W FTP.
// Every preset must pass validate_workout() (checked in server/tests).
// `introduced_version` is the seed version that first shipped each preset.
std::vector<CatalogPreset> catalog() {
    using C = WorkoutCategory;
    using D = WorkoutDifficulty;
    const auto E = [](const char* label, int dur, int start_w, int end_w, int cad) {
        return erg(label, dur, start_w, end_w, cad);
    };
    const auto S = [](const char* label, int dur, int start_g, int end_g, int cad) {
        return sim(label, dur, start_g, end_g, cad);
    };

    std::vector<CatalogPreset> out;
    const auto add = [&out](Workout workout, int introduced_version) {
        out.push_back(seeded(std::move(workout), introduced_version));
    };

    // ---- Warm-up / opener ----
    add(preset(
        "preset-warmup", "Warm Up", C::Warmup, D::Easy,
        "Short opener to loosen your legs and lift your heart rate before the main set.",
        {
            E("Easy spin", 120, 75, 75, 80),
            E("Build", 180, 75, 150, 90),
        }), 1);

    add(preset(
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
        }), 2);

    // ---- Recovery ----
    add(preset(
        "preset-recovery", "Active Recovery Spin", C::Recovery, D::Easy,
        "A gentle twenty-minute spin to flush the legs and recover between hard days.",
        {
            E("Settle in", 180, 85, 105, 85),
            E("Easy spin", 840, 105, 110, 85),
            E("Wind down", 180, 105, 80, 80),
        }), 2);

    // ---- Base / endurance ----
    add(preset(
        "preset-endurance", "Zone 2 Endurance", C::Base, D::Hard,
        "Steady aerobic base with a cadence lift in the middle to build endurance and efficient pedalling.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Endurance", 1800, 145, 145, 88),
            E("Cadence lift", 600, 145, 140, 96),
            E("Endurance", 900, 140, 140, 88),
            E("Cool down", 240, 125, 90, 80),
        }), 2);

    add(preset(
        "preset-long-ride", "Long Ride 90", C::Base, D::Hard,
        "A ninety-minute aerobic ride with a tempo block and a building finish to grow your endurance engine.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Endurance", 1800, 145, 145, 85),
            E("Tempo", 600, 165, 165, 88),
            E("Endurance", 1800, 145, 145, 88),
            E("Build", 600, 150, 160, 90),
            E("Cool down", 300, 120, 80, 80),
        }), 2);

    // ---- Tempo ----
    add(preset(
        "preset-tempo", "Tempo Cruise", C::Tempo, D::Hard,
        "Three ten-minute tempo blocks to build aerobic power and muscular endurance at a controlled effort.",
        {
            E("Warm up", 300, 100, 160, 85),
            E("Tempo", 600, 170, 170, 88),
            E("Recover", 180, 120, 120, 80),
            E("Tempo", 600, 170, 170, 88),
            E("Recover", 180, 120, 120, 80),
            E("Tempo", 600, 170, 170, 88),
            E("Cool down", 300, 115, 80, 80),
        }), 2);

    // ---- Sweet spot ----
    add(preset(
        "preset-sweetspot", "Sweet Spot", C::SweetSpot, D::Hard,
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
        }), 1);

    // ---- Threshold ----
    add(preset(
        "preset-threshold", "2x10 Threshold", C::Threshold, D::Hard,
        "Two ten-minute efforts at FTP with a short recovery - the classic way to lift your sustainable power.",
        {
            E("Warm up", 300, 100, 150, 85),
            E("Threshold", 600, 200, 200, 90),
            E("Recover", 120, 100, 100, 80),
            E("Threshold", 600, 200, 200, 90),
            E("Cool down", 300, 120, 80, 80),
        }), 1);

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
        add(preset(
            "preset-overunders", "Over-Under Threshold", C::Threshold, D::Hard,
            "Surge just above FTP, then settle just below it - teaches your legs to clear lactate on rolling terrain.",
            std::move(steps)), 2);
    }

    add(preset(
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
        }), 2);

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
        add(preset(
            "preset-vo2-short", "VO2 Max 30/15s", C::Vo2Max, D::Hard,
            "Short thirty-second VO2 surges with fifteen-second breathers - two sets to raise your aerobic ceiling.",
            std::move(steps)), 2);
    }

    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 170, 85)};
        const std::vector<WorkoutStep> vo2_block = {
            E("VO2 max", 240, 250, 250, 95),
            E("Recover", 180, 115, 115, 80),
        };
        append_repeated(steps, vo2_block, 5);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        add(preset(
            "preset-vo2-long", "VO2 Max 5x4", C::Vo2Max, D::Extreme,
            "Five four-minute efforts at VO2 max with three minutes of easy spinning - the classic aerobic-capacity builder.",
            std::move(steps)), 2);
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
        add(preset(
            "preset-sprint", "Sprint Starts 6x15s", C::Sprint, D::Hard,
            "Six fifteen-second all-out sprints with full recovery to sharpen your jump and neuromuscular power.",
            std::move(steps)), 2);
    }

    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 165, 85)};
        const std::vector<WorkoutStep> anaerobic_block = {
            E("Anaerobic", 60, 350, 350, 100),
            E("Recover", 150, 110, 110, 80),
        };
        append_repeated(steps, anaerobic_block, 8);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        add(preset(
            "preset-anaerobic", "Anaerobic Power 8x1", C::Sprint, D::Extreme,
            "Eight one-minute anaerobic efforts at high power with long easy recoveries to build your short-term engine.",
            std::move(steps)), 2);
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
        add(preset(
            "preset-rolling-hills", "Rolling Hills", C::Climb, D::Moderate,
            "Rolling SIM gradients up to 4.5% - a varied ride that builds climbing legs without a summit finish.",
            std::move(steps)), 2);
    }

    add(preset(
        "preset-alpine-climb", "Alpine Climb", C::Climb, D::Extreme,
        "A steady SIM climb from 2% foothills to a 10% summit push, then a fast descent - bring your climbing gears.",
        {
            S("Spin in", 300, 0, 200, 85),
            S("Foothills", 600, 200, 500, 78),
            S("Switchbacks", 900, 500, 800, 72),
            S("Summit push", 600, 800, 1000, 66),
            S("Summit crest", 300, 1000, 400, 70),
            S("Descent", 360, 400, -400, 0),
            S("Valley road", 300, -200, 0, 85),
        }), 2);

    {
        std::vector<WorkoutStep> steps = {S("Warm up road", 300, 0, 150, 85)};
        const std::vector<WorkoutStep> hill_block = {
            S("Hill repeat", 90, 500, 800, 75),
            S("Valley spin", 120, 50, 50, 85),
        };
        append_repeated(steps, hill_block, 3);
        steps.push_back(S("Cool down", 180, 0, 0, 85));
        add(preset(
            "preset-hill-repeats", "Hill Repeats", C::Climb, D::Moderate,
            "Three short SIM hill repeats at 5-8% with easy valley recoveries - a quick, focused climbing hit.",
            std::move(steps)), 2);
    }

    // ---- Mixed ERG + SIM race simulation ----
    add(preset(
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
        }), 2);

    // =====================================================================
    // Seed version 3 additions: more variety in structure, duration and mode.
    // =====================================================================

    // ---- Recovery / warm-up variants ----
    add(preset(
        "preset-recovery-spin-10", "Ten-Minute Flush", C::Recovery, D::Easy,
        "A quick ten-minute easy spin to flush the legs on a rest day or between hard sessions.",
        {
            E("Settle in", 120, 80, 95, 85),
            E("Easy spin", 360, 95, 100, 88),
            E("Wind down", 120, 95, 75, 80),
        }), 3);

    // ---- Base / endurance variants ----
    add(preset(
        "preset-cadence-drills", "Cadence Drill Spin", C::Base, D::Moderate,
        "Aerobic base with cadence drills: fast smooth spins to build leg speed and low-rpm pushes for torque.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Fast cadence", 180, 140, 140, 102),
            E("Easy spin", 90, 135, 135, 85),
            E("Torque push", 180, 150, 150, 72),
            E("Easy spin", 90, 135, 135, 85),
            E("Fast cadence", 180, 140, 140, 102),
            E("Easy spin", 90, 135, 135, 85),
            E("Torque push", 180, 150, 150, 72),
            E("Easy spin", 90, 135, 135, 85),
            E("Fast cadence", 180, 140, 140, 102),
            E("Easy spin", 90, 135, 135, 85),
            E("Torque push", 180, 150, 150, 72),
            E("Easy spin", 90, 135, 135, 85),
            E("Fast cadence", 180, 140, 140, 102),
            E("Easy spin", 90, 135, 135, 85),
            E("Torque push", 180, 150, 150, 72),
            E("Easy spin", 90, 135, 135, 85),
            E("Cool down", 240, 125, 85, 80),
        }), 3);

    add(preset(
        "preset-progressive-long-ride", "Progressive Long Ride", C::Base, D::Hard,
        "A two-hour progressive ride that builds from easy endurance through tempo to a brisk finishing block.",
        {
            E("Warm up", 300, 100, 145, 85),
            E("Endurance", 1800, 145, 145, 86),
            E("Tempo", 900, 160, 160, 90),
            E("Endurance", 1500, 148, 148, 86),
            E("Tempo", 900, 166, 166, 90),
            E("Endurance", 900, 148, 148, 86),
            E("Build", 600, 158, 175, 92),
            E("Cool down", 300, 120, 80, 80),
        }), 3);

    // ---- Tempo variants ----
    {
        // 3 sets of 4 x (2:30 tempo / 0:30 surge), with easy set recoveries.
        std::vector<WorkoutStep> steps = {E("Warm up", 300, 100, 160, 85)};
        for (int set = 0; set < 3; ++set) {
            if (set > 0) steps.push_back(E("Set recover", 180, 110, 110, 80));
            for (int rep = 0; rep < 4; ++rep) {
                steps.push_back(E("Tempo", 150, 168, 168, 88));
                steps.push_back(E("Surge", 30, 215, 215, 95));
            }
        }
        steps.push_back(E("Cool down", 300, 115, 80, 80));
        add(preset(
            "preset-tempo-surges", "Tempo With Surges", C::Tempo, D::Hard,
            "Three tempo blocks with thirty-second surges every few minutes to sharpen race-pace changes.",
            std::move(steps)), 3);
    }

    // ---- Sweet spot variants ----
    add(preset(
        "preset-sweetspot-2x15", "Sweet Spot 2x15", C::SweetSpot, D::Hard,
        "Two long fifteen-minute sweet-spot blocks to stack aerobic threshold work with fewer recoveries.",
        {
            E("Warm up", 300, 100, 150, 85),
            E("Sweet spot", 900, 175, 175, 88),
            E("Recover", 240, 110, 110, 80),
            E("Sweet spot", 900, 175, 175, 88),
            E("Cool down", 300, 120, 80, 80),
        }), 3);

    {
        // 3 sets of 3 x (2 min over / 1 min under) around sweet spot.
        std::vector<WorkoutStep> steps = {E("Warm up", 300, 100, 150, 85)};
        for (int set = 0; set < 3; ++set) {
            if (set > 0) steps.push_back(E("Set recover", 180, 110, 110, 80));
            for (int rep = 0; rep < 3; ++rep) {
                steps.push_back(E("Over", 120, 190, 190, 92));
                steps.push_back(E("Under", 60, 165, 165, 86));
            }
        }
        steps.push_back(E("Cool down", 300, 120, 80, 80));
        add(preset(
            "preset-sweetspot-overunders", "Sweet Spot Over-Under", C::SweetSpot, D::Hard,
            "Alternate just above and just below sweet spot to practice clearing lactate at a controlled effort.",
            std::move(steps)), 3);
    }

    {
        // 5 x 5 min staircase through 158 -> 190 W with 90 s easy spins.
        std::vector<WorkoutStep> steps = {E("Warm up", 300, 100, 150, 85)};
        const int powers[] = {158, 166, 174, 182, 190};
        for (int i = 0; i < 5; ++i) {
            if (i > 0) steps.push_back(E("Recover", 90, 115, 115, 80));
            steps.push_back(E("Step", 300, powers[i], powers[i], 90));
        }
        steps.push_back(E("Cool down", 300, 120, 80, 80));
        add(preset(
            "preset-sweetspot-staircase", "Sweet Spot Staircase", C::SweetSpot, D::Hard,
            "Five ascending five-minute steps climb through sweet spot, turning up the power while staying aerobic.",
            std::move(steps)), 3);
    }

    // ---- Threshold variants ----
    add(preset(
        "preset-threshold-2x20", "Threshold 2x20", C::Threshold, D::Hard,
        "Two classic twenty-minute threshold efforts with a short recovery - the benchmark session for FTP gains.",
        {
            E("Warm up", 360, 100, 160, 85),
            E("Threshold", 1200, 200, 200, 90),
            E("Recover", 300, 110, 110, 80),
            E("Threshold", 1200, 202, 202, 90),
            E("Cool down", 300, 120, 80, 80),
        }), 3);

    add(preset(
        "preset-threshold-ramps", "Threshold Ramps", C::Threshold, D::Hard,
        "Ascending and descending ramps around FTP to build sustainable power across changing intensities.",
        {
            E("Warm up", 300, 100, 160, 85),
            E("Ascending ramp", 600, 185, 215, 90),
            E("Recover", 180, 110, 110, 80),
            E("Descending ramp", 600, 215, 185, 90),
            E("Recover", 180, 110, 110, 80),
            E("Final ramp", 480, 190, 220, 92),
            E("Cool down", 300, 120, 80, 80),
        }), 3);

    // ---- VO2 max variants ----
    {
        std::vector<WorkoutStep> steps = {E("Warm up", 360, 100, 170, 85)};
        const std::vector<WorkoutStep> vo2_block = {
            E("VO2 max", 240, 250, 250, 95),
            E("Recover", 180, 115, 115, 80),
        };
        append_repeated(steps, vo2_block, 4);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        add(preset(
            "preset-vo2-4x4", "VO2 Max 4x4", C::Vo2Max, D::Hard,
            "Four four-minute efforts at VO2 max with three minutes of easy spinning - a focused aerobic-capacity hit.",
            std::move(steps)), 3);
    }

    {
        // 2 sets of 8 x (40 s at 270 W / 20 s at 110 W).
        std::vector<WorkoutStep> steps = {
            E("Warm up", 300, 100, 150, 85),
            E("Build", 180, 150, 190, 95),
            E("Settle", 120, 110, 110, 80),
        };
        const std::vector<WorkoutStep> micro_block = {
            E("VO2 surge", 40, 270, 270, 100),
            E("Breather", 20, 110, 110, 90),
        };
        append_repeated(steps, micro_block, 8);
        steps.push_back(E("Set recover", 180, 110, 110, 80));
        append_repeated(steps, micro_block, 8);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        add(preset(
            "preset-vo2-40-20", "VO2 40/20 Micros", C::Vo2Max, D::Hard,
            "Two sets of eight 40/20 micro-intervals to spend more time near VO2 max without a long grind.",
            std::move(steps)), 3);
    }

    // ---- Sprint / anaerobic variants ----
    {
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 150, 85)};
        const std::vector<WorkoutStep> sprint_block = {
            E("Neuromuscular sprint", 10, 500, 500, 115),
            E("Full recover", 140, 90, 90, 75),
        };
        append_repeated(steps, sprint_block, 8);
        steps.push_back(E("Cool down", 300, 110, 80, 80));
        add(preset(
            "preset-neuro-sprints", "Neuromuscular Sprints", C::Sprint, D::Hard,
            "Eight ten-second all-out sprints with full recovery to sharpen pure leg speed and neuromuscular power.",
            std::move(steps)), 3);
    }

    {
        // 2 sets of 8 x (20 s at 330 W / 40 s float at 120 W).
        std::vector<WorkoutStep> steps = {E("Warm up", 420, 100, 160, 85)};
        const std::vector<WorkoutStep> micro_block = {
            E("Microburst", 20, 330, 330, 105),
            E("Float", 40, 120, 120, 80),
        };
        for (int set = 0; set < 2; ++set) {
            if (set > 0) steps.push_back(E("Set recover", 180, 110, 110, 80));
            append_repeated(steps, micro_block, 8);
        }
        steps.push_back(E("Cool down", 300, 115, 80, 80));
        add(preset(
            "preset-microbursts", "Microbursts 2x8", C::Sprint, D::Hard,
            "Two sets of short twenty-second microbursts with forty-second floats to build repeatable anaerobic power.",
            std::move(steps)), 3);
    }

    // ---- Climb / gradient variants (SIM and mixed ERG+SIM) ----
    add(preset(
        "preset-mountain-updown", "Mountain Up & Down", C::Climb, D::Hard,
        "A SIM mountain loop: long climb from 2% to 10%, a fast descent to -5% and a valley run-in.",
        {
            S("Warm up road", 300, 0, 150, 85),
            S("Foothills", 600, 150, 400, 80),
            S("Climb", 900, 400, 700, 74),
            S("Steep pitch", 600, 700, 1000, 66),
            S("Crest", 240, 1000, 200, 70),
            S("Fast descent", 600, 200, -500, 0),
            S("Valley run-in", 300, -500, 0, 85),
        }), 3);

    {
        // 3 mixed blocks: low-cadence ERG grind -> steep SIM pitch -> easy spin.
        std::vector<WorkoutStep> steps = {E("Warm up", 300, 100, 150, 85)};
        for (int set = 0; set < 3; ++set) {
            steps.push_back(E("Big-gear grind", 360, 175, 175, 55));
            steps.push_back(S("Steep pitch", 240, 400, 700, 65));
            steps.push_back(E("Easy spin", 120, 115, 115, 85));
        }
        steps.push_back(E("Cool down", 300, 115, 80, 80));
        add(preset(
            "preset-low-cadence-grind", "Low-Cadence Grind", C::Climb, D::Hard,
            "Three mixed ERG and SIM big-gear blocks: low-cadence ERG grinds into steep SIM pitches with easy spins.",
            std::move(steps)), 3);
    }

    // =====================================================================
    // Seed version 4 additions: more SIM-gradient climbs and mixed climbing.
    // =====================================================================

    // ---- Climb / gradient sessions (SIM-only and mixed ERG+SIM) ----
    {
        // Two sustained SIM climbs separated by a valley descent and easy spin.
        std::vector<WorkoutStep> steps = {
            S("Valley warm-up", 300, 0, 200, 85),
            S("First peak", 660, 200, 900, 72),
            S("Peak one crest", 180, 900, 300, 72),
            S("Descent one", 360, 300, -450, 0),
            S("Valley road", 300, -450, 100, 85),
            S("Second peak", 720, 100, 1000, 70),
            S("Summit crest", 240, 1000, 200, 70),
            S("Descent two", 360, 200, -400, 0),
            S("Valley run-in", 300, -400, 0, 85),
        };
        add(preset(
            "preset-twin-peaks", "Twin Peaks", C::Climb, D::Hard,
            "Two sustained SIM climbs peaking at 9-10% with a valley descent and spin between them - a long day with two summits.",
            std::move(steps)), 4);
    }

    {
        // 3 x 6 min moderate SIM tempo climbs with easy valley spins.
        std::vector<WorkoutStep> steps = {S("Warm up road", 300, 0, 150, 85)};
        const std::vector<WorkoutStep> climb_block = {
            S("Tempo climb", 360, 350, 500, 82),
            S("Valley spin", 180, 50, 50, 88),
        };
        append_repeated(steps, climb_block, 3);
        steps.push_back(S("Cool down", 180, 0, 0, 85));
        add(preset(
            "preset-tempo-climbs-3x6", "Tempo Climbs 3x6", C::Climb, D::Moderate,
            "Three six-minute SIM tempo climbs at 3.5-5% with easy valley spins - a steady climbing workout at a controlled effort.",
            std::move(steps)), 4);
    }

    {
        // 3 laps of a short kicker, crest, long negative descent and valley return.
        std::vector<WorkoutStep> steps = {S("Warm up", 240, 0, 100, 85)};
        const std::vector<WorkoutStep> lap_block = {
            S("Kicker", 120, 200, 500, 80),
            S("Crest", 60, 500, 0, 80),
            S("Descent", 180, 0, -500, 0),
            S("Valley return", 120, -500, 0, 88),
        };
        append_repeated(steps, lap_block, 3);
        steps.push_back(S("Flat finish", 180, 0, 0, 85));
        add(preset(
            "preset-rolling-descents", "Rolling Descents", C::Climb, D::Moderate,
            "Rolling SIM terrain with three short 2-5% kickers and long -5% descents - climb hard, then spin fast downhill.",
            std::move(steps)), 4);
    }

    add(preset(
        "preset-staircase-summit", "Staircase Summit", C::Climb, D::Hard,
        "A stepped SIM summit: five five-minute steps climb from 2% to 10% with short valley recoveries, then a long descent.",
        {
            S("Warm up road", 300, 0, 200, 85),
            S("Step 2%", 300, 200, 200, 82),
            S("Recovery", 60, 50, 50, 88),
            S("Step 4%", 300, 400, 400, 78),
            S("Recovery", 60, 100, 100, 88),
            S("Step 6%", 300, 600, 600, 74),
            S("Recovery", 60, 150, 150, 88),
            S("Step 8%", 300, 800, 800, 70),
            S("Recovery", 60, 200, 200, 88),
            S("Summit step", 300, 1000, 1000, 66),
            S("Summit crest", 180, 1000, 300, 70),
            S("Descent", 360, 300, -400, 0),
            S("Valley road", 240, -400, 0, 85),
        }), 4);

    {
        // 3 mixed blocks: SIM gradient pitch -> ERG torque -> steeper SIM pitch
        // -> ERG tempo push -> easy spin.
        std::vector<WorkoutStep> steps = {E("Warm up", 300, 100, 150, 85)};
        for (int set = 0; set < 3; ++set) {
            steps.push_back(S("Gradient pitch", 180, 300, 600, 78));
            steps.push_back(E("Torque climb", 180, 180, 180, 60));
            steps.push_back(S("Steep pitch", 150, 500, 800, 70));
            steps.push_back(E("Tempo push", 180, 170, 170, 88));
            steps.push_back(E("Easy spin", 120, 115, 115, 85));
        }
        steps.push_back(E("Cool down", 300, 115, 80, 80));
        add(preset(
            "preset-power-climbs", "Power Climbs", C::Climb, D::Hard,
            "Three mixed ERG and SIM blocks pairing gradient pitches with torque and tempo pushes - a strength-focused climb.",
            std::move(steps)), 4);
    }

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
        for (const auto& entry : catalog()) workouts_.push_back(entry.workout);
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

    // Version-aware library migration: older files only gain the presets
    // introduced after their recorded seed version. Custom workouts, edits
    // and deletions of already-offered presets are always preserved.
    if (seed_version < kWorkoutSeedVersion) {
        for (const auto& entry : catalog()) {
            const auto& builtin = entry.workout;
            if (entry.introduced_version == 1) {
                // Starter presets existed since v1: never re-add them. A v1
                // file gets missing classification metadata filled on
                // untouched legacy rows (existing steps/name are kept).
                if (seed_version < 2) {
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
                }
                continue;
            }
            if (entry.introduced_version <= seed_version) {
                // This preset was already offered in the file's seed version:
                // if it is missing now the rider deleted it, so keep it gone.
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
        save(); // persists the current V|4 marker so migration runs only once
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
