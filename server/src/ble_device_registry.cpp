#include "ble_device_registry.hpp"

#include <mutex>
#include <string>
#include <utility>
#include <vector>

namespace caferide::ble {
namespace {

int slot_index(DeviceKind kind) {
    return static_cast<int>(kind);
}

} // namespace

std::vector<DeviceInfo> DeviceRegistry::devices() const {
    std::lock_guard<std::mutex> lock(dev_m_);
    return devices_;
}

DeviceRegistry::Lookup DeviceRegistry::lookup(const std::string& id,
                                              DeviceKind kind) const {
    std::lock_guard<std::mutex> lock(dev_m_);
    Lookup result;
    for (const auto& d : devices_) {
        if (d.id == id && d.kind == kind) {
            result.found = true;
            break;
        }
    }
    const int idx = slot_index(kind);
    result.active = !active_ids_[idx].empty() && active_ids_[idx] == id;
    return result;
}

bool DeviceRegistry::contains(const std::string& id, DeviceKind kind) const {
    return lookup(id, kind).found;
}

bool DeviceRegistry::is_active(const std::string& id, DeviceKind kind) const {
    return lookup(id, kind).active;
}

void DeviceRegistry::set_active(DeviceKind kind, const std::string& id) {
    const int idx = slot_index(kind);
    std::lock_guard<std::mutex> lock(dev_m_);
    const std::string old = active_ids_[idx];
    active_ids_[idx] = id;
    if (!old.empty() && old != id) {
        for (auto& d : devices_) {
            if (d.kind == kind && d.id == old) d.connected = false;
        }
    }
    for (auto& d : devices_) {
        if (d.kind == kind && d.id == id) {
            d.connected = true;
            return;
        }
    }
    DeviceInfo d;
    d.kind = kind;
    d.id = id;
    d.name = id;
    d.rssi = 0;
    d.connected = true;
    devices_.insert(devices_.begin(), std::move(d));
}

void DeviceRegistry::clear_active(DeviceKind kind) {
    const int idx = slot_index(kind);
    std::lock_guard<std::mutex> lock(dev_m_);
    const std::string old = std::move(active_ids_[idx]);
    active_ids_[idx].clear();
    if (old.empty()) return;
    for (auto& d : devices_) {
        if (d.kind == kind && d.id == old) d.connected = false;
    }
}

void DeviceRegistry::merge_scan_results(const std::vector<DeviceInfo>& discovered) {
    std::lock_guard<std::mutex> lock(dev_m_);
    auto previous = std::move(devices_);
    std::vector<DeviceInfo> merged = discovered;
    for (auto& d : merged) {
        d.connected = active_ids_[slot_index(d.kind)] == d.id;
    }
    for (int idx = 0; idx < 3; ++idx) {
        const DeviceKind kind = static_cast<DeviceKind>(idx);
        const std::string& id = active_ids_[idx];
        if (id.empty()) continue;
        bool present = false;
        for (const auto& d : merged) {
            if (d.kind == kind && d.id == id) {
                present = true;
                break;
            }
        }
        if (present) continue;
        DeviceInfo d;
        d.kind = kind;
        d.id = id;
        d.name = id;
        d.rssi = 0;
        d.connected = true;
        for (const auto& old : previous) {
            if (old.kind == kind && old.id == id) {
                d.name = old.name;
                d.rssi = old.rssi;
                break;
            }
        }
        merged.insert(merged.begin(), std::move(d));
    }
    devices_ = std::move(merged);
}

} // namespace caferide::ble
