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
| Decoupled frontend/backend | Any number of clients (web dashboard, mobile, smart display) can subscribe |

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
- **Frontend** connects, decodes frames with a `DataView`, and updates the graphs.

---

## 3. Repository layout

```
CafeRide/
├── ARCHITECTURE.md        ← this file
├── README.md
├── CMakeLists.txt          ← top-level build
├── backend/
│   ├── CMakeLists.txt
│   ├── include/
│   │   ├── protocol.hpp    ← binary frame encode/decode (shared spec)
│   │   ├── ws_server.hpp   ← minimal RFC 6455 WebSocket server
│   │   └── sensors.hpp     ← sensor source interface + mock
│   └── src/
│       ├── main.cpp
│       ├── ws_server.cpp
│       └── sensors.cpp
└── frontend/
    ├── package.json
    ├── tsconfig.json
    ├── index.html
    └── src/
        ├── main.ts         ← WS client + render loop
        └── protocol.ts     ← DataView decoder (mirror of backend)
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

| `type` | Name        | Payload |
|--------|-------------|---------|
| `0x01` | `SENSOR_DATA` | one or more sensor samples |
| `0x02` | `SENSOR_LIST` | table of available sensors |
| `0x03` | `HEARTBEAT`   | server tick / uptime |
| `0x04` | `ERROR`       | error code + message |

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

Error codes: `1` sensor source disconnected, `2` unknown metric.

> **Why binary, not JSON:** a `SENSOR_DATA` frame for 5 sensors is ~5 × 11 + 3 = 58
> bytes. The same data in JSON is several hundred bytes and needs a parser. Binary keeps
> per-frame cost near zero on both ends.

---

## 5. BLE / FTMS notes (for the real sensor path)

- The Bluetooth SIG **Fitness Machine Service (FTMS)** profile (UUID `0x1826`) is what
  Zwift and trainers use. Power is the **CSC (Cycling Speed & Cadence)** or
  **Power Control Point** characteristic.
- Values arrive as **little-endian** 16-bit fields; a 32,000 W reading usually means the
  byte order was interpreted wrong.
- The backend abstracts BLE behind a `SensorSource` interface so the platform-specific
  transport (CoreBluetooth on macOS, BlueZ/D-Bus on Linux, WinRT on Windows) can be
  swapped without touching the protocol or the poller.
- For now the scaffold ships a **mock sensor source** that emits plausible values, so the
  whole pipeline (poll → encode → WS → decode → graph) can be built and tested before any
  hardware is involved.

---

## 6. Build system

- **CMake ≥ 3.18** (`cmake --init` friendly), C++17.
- Platform-specific BLE libraries are linked inside `if(APPLE)` / `if(UNIX)` /
  `if(WIN32)` blocks so the same `CMakeLists.txt` works everywhere.
- The WebSocket server is a small RFC 6455 implementation written in-tree. The only
  external dependency is **OpenSSL**, used solely to compute the handshake SHA-1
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

- **Phase 0 — Scaffold** ✅ (this commit): repo layout, CMake, mock sensor → WS → graph.
- **Phase 1 — Protocol & transport** ✅: binary encoder/decoder + WS server broadcasting
  mock data (`SENSOR_DATA` / `SENSOR_LIST` / `HEARTBEAT` / `ERROR`); frontend renders
  live graphs.
- **Phase 2 — Real BLE (macOS)**: CoreBluetooth transport behind `SensorSource`.
- **Phase 3 — Real BLE (Linux/Windows)**: BlueZ and WinRT transports.
- **Phase 4 — Product features**: ride recording, multiple trainers, calibration,
  overlays, export (FIT/CSV).

---

## 8. Open decisions

- Single client vs. many concurrent WebSocket clients (scaffold supports N).
- Push-only vs. request/response (e.g. a `SET_METRIC_RATE` control frame) — deferred.
- Whether to add a broker (MQTT) later for multi-app fan-out — deferred.