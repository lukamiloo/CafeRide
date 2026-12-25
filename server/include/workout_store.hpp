// Persisted workout library (~/.caferide/workouts).
//
// Simple line-based text format (no JSON dependency):
//   W|<id>|<name>
//   S|<duration_s>|<start_w>|<end_w>|<cadence>|<label>          (legacy, ERG)
//   S2|<duration_s>|<start_w>|<end_w>|<cadence>|<mode>|<start_grade>|<end_grade>|<label>
// S2 stores the target mode (0 = ERG, 1 = SIM) and SIM grade ramp in 0.01 %
// units. Legacy S records load unchanged as ERG steps with grade 0.
// On first run (no file yet) the library is seeded with a few starter presets.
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

    // Create assigns a fresh id. Caller validates before calling.
    Workout create(const std::string& name, const std::vector<WorkoutStep>& steps);
    bool update(const std::string& id, const std::string& name,
                const std::vector<WorkoutStep>& steps);
    bool remove(const std::string& id);

    void save() const;

private:
    std::string path_;
    std::vector<Workout> workouts_;
    int next_id_ = 1;
};

} // namespace caferide
