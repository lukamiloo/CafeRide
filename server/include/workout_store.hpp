// Persisted workout library (~/.caferide/workouts).
//
// Simple line-based text format (no JSON dependency):
//   V|<seed-version>                                          (4 = gradient climb catalog)
//   W|<id>|<name>|<category>|<difficulty>|<description>
//   S|<duration_s>|<start_w>|<end_w>|<cadence>|<label>          (legacy, ERG)
//   S2|<duration_s>|<start_w>|<end_w>|<cadence>|<mode>|<start_grade>|<end_grade>|<label>
// S2 stores the target mode (0 = ERG, 1 = SIM) and SIM grade ramp in 0.01 %
// units. Legacy S records load unchanged as ERG steps with grade 0.
// W classification fields are optional on load: old W|id|name lines load as
// General / Moderate / no description; old readers ignore the extra fields.
// On first run (no file yet) the library is seeded with the full preset catalog
// covering every training category. Migration on load is version-aware: v1
// files (3 starter presets, no V line) gain v2 + v3 + v4 presets (deleted
// starter presets stay deleted), v2 files (18 presets) gain v3 + v4 presets
// (deleted v2 presets stay deleted), v3 files (33 presets) gain only the five
// v4 gradient presets (deleted v2/v3 presets stay deleted), and v4 files are
// left untouched. Custom workouts, edits and deletions are always preserved.
#pragma once

#include "workout.hpp"

#include <optional>
#include <string>
#include <vector>

namespace caferide {

std::string default_workouts_path();

class WorkoutStore {
public:
    explicit WorkoutStore(std::string path = default_workouts_path());

    // Load from disk; if the file does not exist, seed presets and save.
    void load();

    const std::vector<Workout>& all() const { return workouts_; }
    std::optional<Workout> find(const std::string& id) const;

    // Create assigns a fresh id. Caller validates before calling. Metadata
    // defaults keep older two/three-argument callers valid.
    Workout create(const std::string& name, const std::vector<WorkoutStep>& steps,
                   WorkoutCategory category = WorkoutCategory::General,
                   WorkoutDifficulty difficulty = WorkoutDifficulty::Moderate,
                   const std::string& description = "");
    bool update(const std::string& id, const std::string& name,
                const std::vector<WorkoutStep>& steps,
                WorkoutCategory category = WorkoutCategory::General,
                WorkoutDifficulty difficulty = WorkoutDifficulty::Moderate,
                const std::string& description = "");
    bool remove(const std::string& id);

    void save() const;

private:
    std::string path_;
    std::vector<Workout> workouts_;
    int next_id_ = 1;
};

} // namespace caferide
