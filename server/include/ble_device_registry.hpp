// Pure device discovery / active-link bookkeeping.
//
// Owns the cached device snapshot shown by DeviceSwitcher::devices() and the
// per-slot active device ids. No SimpleBLE dependency: the worker classifies
// advertisements and hands plain DeviceInfo rows to merge_scan_results().
#pragma once

#include "device_switcher.hpp"

#include <mutex>
#include <string>
#include <vector>

namespace caferide::ble {

class DeviceRegistry {
public:
    struct Lookup {
        bool found = false;
        bool active = false;
    };

    // Snapshot copy of the most recent scan (safe to call from any thread).
    std::vector<DeviceInfo> devices() const;

    bool contains(const std::string& id, DeviceKind kind) const;
    bool is_active(const std::string& id, DeviceKind kind) const;
    // Atomically answers the two questions select() needs from one lock.
    Lookup lookup(const std::string& id, DeviceKind kind) const;

    void set_active(DeviceKind kind, const std::string& id);
    void clear_active(DeviceKind kind);

    // Merge fresh scan entries with currently active links: connected
    // peripherals often stop advertising, so preserve them as connected.
    void merge_scan_results(const std::vector<DeviceInfo>& discovered);

private:
    mutable std::mutex dev_m_;
    std::vector<DeviceInfo> devices_; // guarded by dev_m_
    std::string active_ids_[3];       // guarded by dev_m_
};

} // namespace caferide::ble
