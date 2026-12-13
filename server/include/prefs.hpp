// Persisted sensor selection.
//
// Remembers the last device chosen per kind (trainer/power, heart rate,
// cadence) so the app can auto-reconnect them on the next launch. Stored as a
// tiny key=value file under ~/.caferide/prefs so there is no JSON dependency.
#pragma once

#include <string>

namespace caferide {

struct StoredSelection {
    std::string trainer_id; // SimpleBLE identifier, empty = none/auto
    std::string hr_id;
    std::string cadence_id;
};

// Load the saved selection (empty ids when none saved yet).
StoredSelection load_selection();

// Persist the selection, overwriting the file.
void save_selection(const StoredSelection& selection);

} // namespace caferide
