# Phase 2a spike — SimpleBLE probe

Throwaway probe used to de-risk the real BLE path before Phase 2b. It answers:

1. Can this machine scan/connect at all (macOS Bluetooth permission)?
2. Which services/characteristics does the Saris trainer expose?
3. Does the FTMS control point accept `Request Control` + `Set Target Power`?
4. What do Indoor Bike Data notifications look like (so parsers can be tested from
   captured bytes)?

## Build

From the repository root:

```sh
cmake -S tools/spike -B cmake-build-spike
cmake --build cmake-build-spike -j
```

## Use

From the repository root:

```sh
# 1. See what's around
./cmake-build-spike/ble_spike --list

# 2. Connect to the trainer (identifier contains "Hammer"), dump GATT,
#    request control, set 150 W, watch data for 15 s
./cmake-build-spike/ble_spike --id Hammer --watts 150 --watch 15

# 3. If the name filter doesn't match, use the index from --list
./cmake-build-spike/ble_spike --index 3

# 4. Dump GATT only, no ERG writes
./cmake-build-spike/ble_spike --index 3 --read-only
```

Useful options: `--scan <seconds>`, `--watch <seconds>`, `--watts <n>`, `--read-only`.

## What to capture for Phase 2c

- Full `GATT database` output.
- The `supported power range` line.
- The control response lines (`result=0x01 (success)` means ERG works).
- A few Indoor Bike Data notification hex dumps. Add a temporary
  `std::printf("  raw: %s\n", hex(payload).c_str());` in the notify callback if
  needed, and save the bytes for parser unit tests.

## macOS notes

- The Bluetooth permission prompt may be attributed to the parent app
  (Terminal/iTerm/VS Code), not to the binary. Check
  **System Settings → Privacy & Security → Bluetooth**.
- A trainer already connected to Zwift or a phone cannot be connected by macOS.
  Disconnect it there first.
- If no devices appear at all, the permission was likely denied; toggle it in
  System Settings and re-run.
