# CafeRide — Architecture & Plan

CafeRide is an OS-agnostic cycling-trainer tracking app (Zwift-style): a **C++ backend**
that polls BLE sensors and a **TypeScript frontend** that renders live stats. The two
communicate over a **binary protocol on a WebSocket**, chosen for low latency and a
tiny on-the-wire footprint.

---

## 1. Goals & constraints

| Goal | Why it matters |
|------|----------------|
| Low latency, "little to no lag" | Real-time power/cadence/HR graphs must update as you pedal |
| Lightweight updates | Streaming raw sensor deltas, not re-sending whole state each frame |
| OS-agnostic | Backend must run on macOS, Linux, (and ideally Windows) without code changes |
| Decoupled server/clients | Any number of clients (web dashboard, mobile, smart display) can subscribe |

### Why WebSocket + binary structs (not MQTT / gRPC-Web)

- **MQTT** — great for fan-out to many consumers and "last known value" via a broker,
  but adds a broker dependency, TCP head-of-line blocking, and JSON/parse overhead.
  Overkill for a single-machine trainer→dashboard link.
- **gRPC-Web** — strong typing and throughput, but needs a transcoder/proxy and is
  heavier to stand up.
- **WebSocket + binary structs** — direct, connection-oriented, no broker, and a binary
  frame is the smallest possible payload. This is the recommended transport.

> If CafeRide later scales to many clients / mobile apps, a broker (MQTT) or a
> pub/sub layer can be added *behind* the same binary protocol.

---

## 2. High-level architecture

```
┌─────────────────────────────┐        ┌──────────────────────────────┐
│      C++ Backend             │        │     TypeScript Frontend       │
│                         │  WS    │                          │
│  ┌─────────────────────┐   │ binary │  ┌──────────────────────┐   │
│  │  Sensor Poller       │   │ frames │  │  WS Client            │   │
│  │  (BLE transport)     │◄──┼───────┼─►│  DataView parser       │   │
│  └─────────┬───────────┘   │        │  └──────────┬───────────┘   │
│            │                │        │             │                │
│  ┌─────────▼───────────┐   │        │  ┌──────────▼───────────┐   │
│  │  Binary Encoder       │   │        │  │  Live Graph / UI      │   │
│  │  (little-endian)      │   │        │  └──────────────────────┘   │
│  └───────────────────────┘   │        │                              │
└─────────────────────────────┘        └──────────────────────────────┘
```

- **Backend** owns the BLE connections, polls each sensor on a fixed tick, encodes the
  latest values into binary frames, and broadcasts them to every connected client.
  Sensor reads come from a cache filled by BLE notifications on a separate thread, so the
  poll loop never blocks on Bluetooth (§5).
- **Frontend** connects, decodes frames with a `DataView`, and updates the graphs.

---

## 3. Repository layout

```
CafeRide/
├── docs/                    ← ARCHITECTURE.md (this file) + protocol.md (wire spec)
├── README.md
├── CMakeLists.txt           ← top-level build + test registration
├── server/                  ← C++ backend (the single service)
│   ├── CMakeLists.txt
│   ├── Info.plist           ← macOS Bluetooth usage description
│   ├── include/
│   │   ├── protocol.hpp       ← binary frame builders (shared wire spec)
│   │   ├── ws_server.hpp      ← minimal RFC 6455 WebSocket server
│   │   ├── sensors.hpp        ← SensorSource interface + mock + shared channel list
│   │   ├── trainer_control.hpp ← TrainerControl capability interface
│   │   ├── device_switcher.hpp ← DeviceSwitcher capability interface
│   │   ├── ble_source.hpp     ← SimpleBLE source factory / config
│   │   ├── ble_parsers.hpp    ← pure FTMS/CPS/HR parsers (unit-tested)
│   │   ├── ble_control.hpp    ← FTMS control-point state machine (unit-testable)
│   │   ├── backend.hpp        ← Backend owner: source + resolved capabilities
│   │   ├── cli.hpp            ← CliOptions (parsed command line)
│   │   ├── session.hpp        ← Session: owns backend, poll + broadcast loop
│   │   └── application.hpp    ← Application: wires server + session, runs the loop
│   ├── src/                   ← one .cpp per header above
│   └── tests/
│       └── unit_tests.cpp     ← protocol + parser unit tests (no hardware)
├── clients/
│   ├── renderer/            ← Vite + TypeScript UI (dashboard + HUD)
│   │   ├── index.html         ← dashboard entry (root div + src/main.ts)
│   │   ├── hud.html           ← pop-out HUD entry (src/hud-main.ts)
│   │   ├── vite.config.ts     ← multi-page build (index + hud)
│   │   └── src/
│   │       ├── main.ts, hud-main.ts ← bootstraps
│   │       ├── app/           ← store, telemetry wiring, router, formatters
│   │       ├── components/    ← modal, metric card, power profile
│   │       ├── screens/       ← home, ride, workouts, settings, hud
│   │       └── styles/        ← tokens (theme) + per-screen CSS
│   └── desktop/             ← Electron shell (main process, preloads, windows)
└── packages/
    └── core/                ← @caferide/core (protocol, TelemetryClient, effort palette)
├── tools/
│   └── spike/               ← Phase 2a throwaway SimpleBLE probe
│       ├── ble_spike.cpp
│       ├── Info.plist
│       └── CMakeLists.txt
└── scripts/
    ├── dev.sh               ← build + test + run the whole stack
    └── protocol_smoke.mjs   ← end-to-end protocol smoke test
```

---

## 4. Binary wire protocol (v1)

All integers are **little-endian** (matches BLE FTMS byte order). Every WebSocket
message is one frame:

```
┌──────────┬──────────┬───────────────┐
│ type:u8 │ len:u16  │ payload...   │
└──────────┴──────────┴───────────────┘
```

### Message types

| `type` | Name               | Direction | Payload |
|--------|--------------------|-----------|---------|
| `0x01` | `SENSOR_DATA`      | S → C     | one or more sensor samples |
| `0x02` | `SENSOR_LIST`      | S → C     | table of available sensors |
| `0x03` | `HEARTBEAT`        | S → C     | server tick / uptime |
| `0x04` | `ERROR`            | S → C     | error code + message |
| `0x05` | `SET_TARGET_POWER` | C → S     | ERG target in watts |
| `0x06` | `TRAINER_STATE`    | S → C     | current resistance mode + target |
| `0x07` | `DEVICE_LIST`      | S → C     | discovered BLE devices |
| `0x08` | `SCAN`             | C → S     | request a fresh BLE scan |
| `0x09` | `SELECT_DEVICE`    | C → S     | pick which device to connect |

`0x01`–`0x04` are the Phase 1 set; `0x05`–`0x09` are additive and do not change the
existing frames, so a Phase 1 client keeps working against a Phase 2 backend.

### `SENSOR_DATA` payload

Repeated sample records, each:

```
sensor_id : u16
metric    : u8     (see metric table)
value     : f32    (IEEE-754, little-endian)
timestamp : u32    (ms since epoch, low 32 bits)
```

### Metric codes

| Code | Metric   | Units |
|------|----------|-------|
| 0    | POWER    | watts |
| 1    | HEART_RATE| bpm |
| 2    | CADENCE  | rpm |
| 3    | SPEED    | m/s |
| 4    | DISTANCE | m |
| 5    | ENERGY   | kJ |

### `SENSOR_LIST` payload

Repeated sensor records, each:

```
sensor_id : u16
name_len  : u8
name      : name_len bytes (UTF-8)
```

### `HEARTBEAT` payload

```
uptime_s : u32   (seconds since backend start)
```

### `ERROR` payload

```
code    : u16    (see error codes)
msg_len : u16
message : msg_len bytes (UTF-8)
```

Error codes:

| Code | Meaning |
|------|---------|
| 1 | sensor source disconnected |
| 2 | unknown metric |
| 3 | BLE unavailable (no adapter / permission denied) |
| 4 | BLE connect failed |
| 5 | trainer control rejected (unsupported opcode or control not permitted) |

### `SET_TARGET_POWER` payload (client → server)

```
mode       : u8   (0 = off / release, 1 = ERG)
target_w   : i16  (ERG target, watts; clamped to 0..2000)
```

Setting `mode = 1` implicitly enters ERG. `mode = 0` (or a target `<= 0`) releases the
effort by setting the target to `0 W`; the Hammer rejects FTMS `Reset`, so we keep control
and leave ERG idle instead. Use `TRAINER_STATE.mode` for the authoritative state.

### `TRAINER_STATE` payload (server → client)

```
mode       : u8   (0 = off / free ride, 1 = ERG)
target_w   : i16  (last requested target, watts)
control    : u8   (0 = unavailable, 1 = available, 2 = acquired)
```

`control = 0` means the source/trainer exposes no writable FTMS control point, so the
UI disables ERG. `control = 1` means a control point exists but `Request Control` has not
succeeded yet (the UI shows “requesting control…” while ERG is on). `control = 2` means
control is granted. Emitted on change, on connect, and once per second.

### `DEVICE_LIST` payload (server → client)

```
count : u8
repeat count times:
  kind        : u8    (0 = trainer, 1 = heart rate)
  rssi        : i8    (dBm; 0 when unknown)
  connected   : u8    (0/1)
  id_len      : u8
  id          : id_len bytes (UTF-8, SimpleBLE identifier — the selector)
  name_len    : u8
  name        : name_len bytes (UTF-8, advertised name; may be empty)
```

Emitted after `SCAN`, and whenever the scan result set or connection state changes.

### `SCAN` payload (client → server)

Empty. Requests a ~5 s BLE scan; the backend answers with `DEVICE_LIST`.

### `SELECT_DEVICE` payload (client → server)

```
kind   : u8   (0 = trainer, 1 = heart rate)
id_len : u8
id     : id_len bytes (UTF-8, matches a `DEVICE_LIST` id)
```

Switches the connection for that device kind. The previous device of the same kind is
disconnected and its cached values are cleared.

> **Why binary, not JSON:** a `SENSOR_DATA` frame for 5 sensors is ~5 × 11 + 3 = 58
> bytes. The same data in JSON is several hundred bytes and needs a parser. Binary keeps
> per-frame cost near zero on both ends.

---

## 5. BLE layer (real hardware)

### Why SimpleBLE instead of hand-rolled platform transports

The original plan called for CoreBluetooth on macOS, then BlueZ and WinRT. That means
three BLE implementations, three threading models and three sets of pairing quirks for
what should be one feature. **SimpleBLE** (`simpleble::simpleble`, C++ wrapper over the
native OS backends) gives us one implementation for macOS, Linux and Windows, which is
exactly the OS-agnostic goal.

Trade-offs accepted:

- **New external dependency.** Detected with `find_package(simpleble CONFIG QUIET)`; the
  backend still builds everywhere via a `--mock` fallback when it is missing.
- **License:** SimpleBLE is **BUSL-1.1** (source-available, not OSI open source). Fine for
  local/personal use; revisit before distributing CafeRide.
- **Less control over vendor quirks.** If a trainer needs a proprietary control path, that
  parser can still live in-tree on top of SimpleBLE's generic read/write/notify API.

SimpleBLE 1.4.1 is installed under `/usr/local`; its CMake target already links the
Apple frameworks (`CoreBluetooth`, `IOBluetooth`, `IOKit`), so **no Objective-C++ files
are needed** in CafeRide.

### Interfaces

Sensing stays on the existing `SensorSource`; control and discovery are separate, so the
poller and the wire format for data do not grow:

```cpp
// sensing (existing) — 5 fixed channels, unchanged
class SensorSource { /* latest(sensor_id) -> optional sample */ };

// ERG / resistance control (BLE and mock)
class TrainerControl {
  public:
    virtual ~TrainerControl() = default;
    virtual bool control_available() const = 0;     // writable control point?
    virtual bool has_control() const = 0;           // Request Control granted?
    virtual bool erg_active() const = 0;
    virtual int  target_power() const = 0;
    virtual bool set_target_power(int watts) = 0;   // enters ERG
    virtual void release_control() = 0;             // target 0 / idle
};

// discovery + switching
class DeviceSwitcher {
  public:
    virtual ~DeviceSwitcher() = default;
    virtual std::vector<DeviceInfo> devices() const = 0;
    virtual void request_scan() = 0;
    virtual bool select(const std::string& id, DeviceKind kind) = 0;
};
```

`create_backend()` resolves a source and returns a `Backend` that owns it and caches its
`TrainerControl*` / `DeviceSwitcher*` capabilities (null when unsupported). `Session` owns
the `Backend` and drives it; neither `main` nor `Application` ever sees a concrete source.
The sensor list stays **static** (Power, Heart Rate, Cadence, Speed, Distance — ids 1–5);
customization comes later.

### Source construction

`create_backend()` is a single free function that resolves an explicit `--backend`
(falling back to mock with `fell_back = true`) or auto-selects `ble` then `mock`, and
performs the `dynamic_cast`s to the capability interfaces once. With only two backends
this is an honest `if`/`switch`, not a plugin registry; adding a replay-file or ANT+
backend is one extra branch here plus a new source class.

### Application / session split

- **`Application`** owns the `WebSocketServer` and the `Session`, wires the server's
  connect/message/tick callbacks to the session, and runs the event loop.
- **`Session`** owns the `Backend`, holds the broadcast state (trainer state, device list,
  heartbeat), and implements `on_tick` / `on_connect` / `on_message`.
- **`main`** is ~10 lines: parse `CliOptions`, construct `Application`, run.

### Long-runtime behaviour

- The web client history uses fixed `Float64Array` ring buffers with cached DOM refs:
  O(1) writes, constant memory, and no `querySelector` per frame.
- BLE distance integrates `steady_clock` deltas in `double`; the trainer's own odometer is
  ignored (see 2a findings). The wire timestamp is only for display.
- ERG targets use one last-write-wins slot rather than a growing command queue, so a long
  slider drag cannot accumulate work.

### Threading model

SimpleBLE calls (scan, connect, notify callbacks) run outside the 10 Hz WebSocket loop and
can block for seconds. They must never run on the poll loop:

- One dedicated **BLE thread** owns the adapter and all peripherals.
- The WebSocket loop only **enqueues commands** (`scan`, `connect`, `select`,
  `set_target_power`, `release`) onto a small mutex/condvar command queue.
- SimpleBLE notification callbacks update a **mutex-guarded latest-value cache**.
  `latest()` just reads that cache, so the existing poller does not change.
- `DEVICE_LIST`, `TRAINER_STATE` and `ERROR` frames are produced from state snapshots the
  poll loop can read safely.

### Target profiles (priority order)

| Service | UUID | Characteristics used |
|---------|------|----------------------|
| Fitness Machine (FTMS) | `0x1826` | Indoor Bike Data `0x2AD2` (power, cadence, speed, distance, energy), Control Point `0x2AD9`, Supported Power Range `0x2AD6` |
| Cycling Power (CPS) | `0x1818` | Cycling Power Measurement `0x2A63` (power, optional cadence) |
| Cycling Speed & Cadence (CSC) | `0x1816` | CSC Measurement `0x2A5B` (speed + cadence) |
| Heart Rate | `0x180D` | Heart Rate Measurement `0x2A37` |

All multi-byte fields are **little-endian**; FTMS/CPS/CSC/HR all use flags fields, so the
parsers must read the flags first and only then the optional fields that follow. A 32,000 W
reading almost always means the byte order or the flag offset was interpreted wrong.

**Saris smart trainers** (H3/H3 Plus, M2, Magnus) advertise **Bluetooth FTMS** alongside
ANT+ FE-C, and the H3 is confirmed to expose standard FTMS trainer control — so ERG is
expected to work through the `0x2AD9` path with no proprietary fallback. Phase 2a is still
the step that confirms the exact services/characteristics on the actual unit.

**Confirmed on a Saris Hammer 13530 (Phase 2a, 2026-12-08):**

- Advertised services: FTMS `0x1826`, Cycling Power `0x1818`, Device Information `0x180a`,
  plus a vendor service `c0f4013a-a837-4165-bab9-654ef70747c6`.
- FTMS characteristics: `0x2ACC` feature, `0x2AD6` power range, `0x2AD8` cadence range,
  `0x2AD2` Indoor Bike Data (notify), `0x2AD9` Control Point (write + indicate), plus a
  vendor `0d18a170-…` write/indicate characteristic.
- `Request Control` (`0x00`) and `Set Target Power` (`0x05`, 150 W) both returned
  `result=0x01 (success)`, so **ERG works over standard FTMS**; no vendor path needed.
- `0x2AD6` reports `0..100 W`, but the trainer accepts 150 W. Do **not** hard-clamp to the
  reported range; treat a max below ~300 W as a firmware quirk and clamp to a sane
  `0..2000 W` instead.
- `0x2ACC` target-setting features report power and resistance supported, **no heart
  rate**, so HR needs a separate strap.
- FTMS `Reset` (`0x01`) is rejected by the Hammer with an ATT error; rely on disconnect
  (or set target `0`) to release control rather than requiring Reset.
- Indoor Bike Data frames are 13 bytes at rest with flags `0x0074` (speed, cadence, total
  distance, resistance, power). Cadence stayed `0` in the first capture while power read
  28 W at low speed — validate while pedalling, and fall back to CPS `0x2A63` crank data
  if the trainer never reports cadence.
- The reported total-distance field behaves like a persistent odometer (≈359 km and
  rising) whose increments do not match instantaneous speed. Prefer integrating speed for
  session distance; keep the trainer value only as diagnostic data.

### ERG control sequence

1. Connect to the trainer, discover `0x1826`.
2. Read **Supported Power Range** (`0x2AD6`). Sanity-check it before clamping: the Hammer
   reports `0..100 W` yet accepts 150 W, so only clamp when the maximum is plausible.
3. Subscribe to **Control Point** (`0x2AD9`) with SimpleBLE's `indicate()` (the control
   point uses indications, not notifications).
4. `Request Control` (opcode `0x00`) → expect indication `{0x80, 0x00, 0x01}`
   (success). Write with the method the characteristic advertises (`Write Request`
   when `can_write_request()`, otherwise `Write Without Response`).
5. `Set Target Power` (opcode `0x05` + `i16` watts LE) → expect `{0x80, 0x05, 0x01}`.
6. On ERG off: set target power `0` and clear `TRAINER_STATE` to mode `0`. Do **not** rely
   on FTMS `Reset` (`0x01`) — the Hammer rejects it with an ATT error. On device switch or
   disconnect, release control implicitly and re-acquire it if ERG was active.

Failures: `0x02` (opcode unsupported) or a non-success response → emit `ERROR`
(code 5) and set `control = 0` in `TRAINER_STATE`. If the trainer exposes no FTMS control
point, log the services it does expose so a vendor path can be added later.

**Mock ERG:** `set_target_power` pulls simulated power toward the target with a short lag,
so the whole control path (frame → queue → trainer state → UI) is testable with `--mock`
and no hardware.

### Device selection & switching

- On startup, scan ~4–5 s; classify by advertised service: FTMS `0x1826` / CPS `0x1818` /
  CSC `0x1816` → **trainer**; `0x180D` → **heart rate**.
- Auto-connect the first device of each kind (matches the "just works" default), unless
  `--device <name-or-id>` narrows the choice.
- Trainer, HR and cadence are **independent connection slots** with their own link health
  debounce, reconnect retry and cache. Scanning is non-blocking and never disconnects or
  reconnects an active slot; it only refreshes discovery and resolves *disconnected* slots.
- `SCAN` → refresh and publish `DEVICE_LIST` without disturbing any connected sensor.
- `SELECT_DEVICE` → disconnect/reconnect **only that kind's slot** (clear only its cache);
  other connected sensors, including the trainer's ERG session, stay untouched.
- A connected cadence sensor exclusively owns the cadence metric; the trainer's built-in
  cadence is used only while no dedicated cadence sensor is connected.
- Heart rate prefers the dedicated strap; if the trainer's FTMS Indoor Bike Data also
  reports HR and no strap is connected, use the trainer value.

### Fallbacks & failure modes

- **No SimpleBLE at build time** → backend builds mock-only; `--mock` is implicit.
- **No adapter / permission denied** → `ERROR` code 3, stay in mock mode if
  `--mock`/`--fallback` is enabled.
- **Trainer already connected to Zwift/phone** → macOS cannot connect; surface code 4.
- **Disconnect mid-ride** → emit `ERROR` code 1, keep the last values briefly, then
  reconnect with backoff; reconnect also re-subscribes and re-acquires control.
- **Notifications unavailable until subscription** → subscribe during connect, before
  declaring the source ready.

### Testing

- **2a probe (`spike/`):** standalone SimpleBLE program that scans, connects, dumps the
  GATT database, requests control, sets a target and watches notifications. Run
  `cmake -S spike -B cmake-build-spike && cmake --build cmake-build-spike -j`, then
  `./cmake-build-spike/ble_spike --list`. `--selftest` runs the FTMS parser against
  synthetic frames with no BLE.
- **Parsers offline:** unit-test FTMS/CPS/CSC/HR parsers against captured notification
  byte arrays, no hardware or adapter needed.
- **Emulated peripheral:** LightBlue / nRF Connect on a phone can advertise FTMS/CSC/HR
  frames to exercise connect/subscribe/parse paths.
- **Live:** Saris trainer (unpaired from other apps) for FTMS + ERG, plus an HR strap.
- **Mock:** `--mock` covers the full protocol/UI and mock ERG in CI.

---

## 6. Build system

- **CMake ≥ 3.20** (`cmake --init` friendly), C++23.
- BLE support is additive:

  ```cmake
  find_package(simpleble CONFIG QUIET)
  if(simpleble_FOUND)
    target_link_libraries(caferide-backend PRIVATE simpleble::simpleble)
    target_compile_definitions(caferide-backend PRIVATE HAVE_SIMPLEBLE=1)
  endif()
  ```

  `HAVE_SIMPLEBLE` selects the real source in the factory; otherwise the backend falls
  back to the mock. SimpleBLE's imported target carries the platform frameworks, so the
  main build stays plain C++ with no Objective-C++ sources.
- **macOS Info.plist (verified in the 2a spike):** a bare CLI has no bundle plist, and
  CoreBluetooth then reports *Bluetooth is not enabled* even when it is on. Embed a usage
  description into the binary:

  ```cmake
  if(APPLE)
    target_link_options(caferide-backend PRIVATE
      "-sectcreate" "__TEXT" "__info_plist" "${CMAKE_SOURCE_DIR}/spike/Info.plist")
  endif()
  ```

  With that section present the spike could scan normally; without it scanning returned
  nothing. The real backend target needs the same treatment in Phase 2b.
- **Running the backend:** without flags it uses real BLE and auto-selects the first
  trainer/HR; `--mock` forces simulated data. `--device <text>` and `--hr <text>` select
  by identifier/address substring. `BACKEND_ARGS="--mock" ./scripts/dev.sh` does the same
  for the combined dev runner.
- The WebSocket server is a small RFC 6455 implementation written in-tree. The only
  other external dependency is **OpenSSL**, used solely to compute the handshake SHA-1
  (a hand-rolled SHA-1 produced wrong digests, so we stopped rolling our own).

### Event-loop pitfalls (learned the hard way)

These caused the classic "client connects, then everything freezes" symptom:

1. **Non-blocking listener.** `accept()` must never block. The listener socket is
   set `O_NONBLOCK` and the "accept all pending connections" loop stops on
   `EAGAIN`. A blocking listener makes the loop hang inside `accept()` right after
   the first client connects — the tick callback never runs again.
2. **Accepted sockets are forced blocking.** Non-blocking mode is not reliably
   inherited by accepted sockets across platforms, and the handshake read below
   assumes blocking behaviour.
3. **`more` means fragmentation only.** `read_frame`'s `more` out-param means "this
   WebSocket message has more fragments", *not* "there might be more bytes".
   Setting it after a control frame makes the drain loop block in `read()`.
4. **Handle control frames.** `OP_PING` → reply `OP_PONG`; `OP_CLOSE` → treat as a
   disconnect so the client is reaped instead of lingering.
5. **Line-buffer stdout.** `setvbuf(stdout, ..., _IOLBF, 0)` in `main` so logs
   appear immediately when redirected to a file or pipe; otherwise output sits in
   the block buffer and looks like a silent crash.

---

## 7. Milestones

- **Phase 0 — Scaffold** ✅: repo layout, CMake, mock sensor → WS → graph.
- **Phase 1 — Protocol & transport** ✅: binary encoder/decoder + WS server broadcasting
  mock data (`SENSOR_DATA` / `SENSOR_LIST` / `HEARTBEAT` / `ERROR`); frontend renders
  live graphs.
- **Phase 2 — Real BLE + ERG (SimpleBLE)**:
  - **2a — Spike:** throwaway SimpleBLE program that scans, connects to the Saris,
    dumps services/characteristics, requests FTMS control, sets 150 W, watches power.
    De-risks permissions and the trainer's real control-point behaviour first.
    Probe implemented in `spike/`; live Saris Hammer run confirmed FTMS control
    (`Request Control` + `Set Target Power` both succeed) and mapped its GATT database.
  - **2b — Source skeleton ✅:** BLE thread + command queue, connect trainer + HR, fill the
    5 channels, `--mock` factory wiring, reconnect. The real Hammer streams frames through
    the WS server; the HR path is implemented but untested without a strap.
  - **2c — Parsers:** FTMS / CPS / CSC / HR + offline unit tests from captured bytes.
  - **2d — ERG ✅:** Control Point handshake, `SET_TARGET_POWER` / `TRAINER_STATE` frames,
    mock ERG, UI watts slider + Start/Stop. Backend loopback verified in `--mock`; the real
    `Request Control` / `Set Target Power` path is the same sequence the spike confirmed,
    but has not yet been replayed through the backend because the trainer was asleep.
  - **2e — Switching ✅:** `DEVICE_LIST` / `SCAN` / `SELECT_DEVICE`, trainer/HR switching (verified in `--mock`; the real path awaits a wakeful trainer).
  - **2f — Polish:** error frames, backoff reconnect, docs, smoke tests.

  **Robustness pass ✅:** `Backend` owner + capability resolution, last-write-wins ERG
  target, `steady_clock` distance integration, three-state `control` byte, web-client ring
  buffers + cached DOM refs, edge-triggered disconnect notices.

  **Rearchitecture ✅ (2026-12-11):** monorepo layout (`server/`, `clients/web/`, `tools/`,
  `docs/`), OO backend split into `Application` / `Session` / `Backend` / `CliOptions`, and
  BLE parsing + FTMS control-point state extracted into unit-testable `ble_parsers` /
  `ble_control`. Added a CTest target (protocol + parser round-trips) and a canonical
  `docs/protocol.md`.

  **UI shell + sensor categories ✅ (2026-12-12):** web client restructured into
  Home → {Free Ride, Workouts (placeholder), Settings} screens; sensors grouped into
  Trainer/Power Meter, Heart Rate, and Cadence. Cadence is now an independently
  connectable sensor (third `DeviceKind`, CSC 0x2A5B parsing), and the last selection is
  persisted (`~/.caferide/prefs`) and auto-reconnected on launch.

  **Structured ERG workouts ✅ (2026-12-15):** server-owned workout library
  (`~/.caferide/workouts`, seeded starter presets) + pure `WorkoutRunner` state machine
  (flat and ramp steps, advisory cadence cues, user pause + auto-pause on trainer loss,
  natural finish releases ERG). New protocol frames (`SAVE/DELETE/START/STOP_WORKOUT`,
  `SET_WORKOUT_PAUSED`, `WORKOUT_LIST`, `WORKOUT_STATE`); Workouts screen with library,
  power-profile strips and inline editor; Ride screen workout panel (countdown, targets,
  live cadence comparison, pause/stop, complete card with Repeat / Back to Home); HUD
  workout line.
- **Phase 3 — Cross-platform hardening:** use the same SimpleBLE source on Linux/Windows,
  verify BlueZ/WinRT behaviour, package binaries. (No separate transport code needed.)
- **Phase 4 — Product features:** ride recording, multiple trainers, calibration,
  overlays, export (FIT/CSV).

---

## 8. Open decisions

- Single client vs. many concurrent WebSocket clients (scaffold supports N).
- Whether to add a broker (MQTT) later for multi-app fan-out — deferred.
- Persist the last selected trainer/HR across restarts (currently in-memory only).
- Whether to keep the mock as a first-class `--mock` mode in release builds, or gate it
  behind a debug flag.
- Custom channel list / reordering (explicitly out of scope until Phase 4).