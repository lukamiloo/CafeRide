# CafeRide wire protocol (v1)

This is the canonical reference for the binary WebSocket protocol. Two
hand-maintained mirrors implement it and must be kept in sync:

- `server/include/protocol.hpp` — C++ frame builders
- `clients/web/src/protocol.ts` — TypeScript decoder / encoders

The end-to-end smoke test (`scripts/protocol_smoke.mjs`) exercises the full
protocol against a running backend, so wire-level drift fails loudly.

## Frame format

Every WebSocket message (binary opcode) is exactly one frame:

```
[type:u8][len:u16][payload: len bytes]
```

- All integers are **little-endian** (matches BLE FTMS byte order).
- `len` is the payload length in bytes, little-endian u16.
- Frames are additive: adding a message type or a trailing field never breaks an
  older client.

## Message types

| Type | Hex | Direction | Name |
|------|-----|-----------|------|
| `0x01` | `01` | server → client | `SENSOR_DATA` |
| `0x02` | `02` | server → client | `SENSOR_LIST` |
| `0x03` | `03` | server → client | `HEARTBEAT` |
| `0x04` | `04` | server → client | `ERROR` |
| `0x05` | `05` | client → server | `SET_TARGET_POWER` |
| `0x06` | `06` | server → client | `TRAINER_STATE` |
| `0x07` | `07` | server → client | `DEVICE_LIST` |
| `0x08` | `08` | client → server | `SCAN` |
| `0x09` | `09` | client → server | `SELECT_DEVICE` |

## Metric codes

| Code | Name | Wire unit |
|------|------|-----------|
| `0` | Power | W |
| `1` | Heart Rate | bpm |
| `2` | Cadence | rpm |
| `3` | Speed | m/s |
| `4` | Distance | m |
| `5` | Energy | kJ |

Display units (km/h, km) are a client-side concern; the wire is SI.

## `SENSOR_DATA` payload

```
repeat:
  sensor_id : u16
  metric    : u8
  value     : f32 (little-endian IEEE-754)
  timestamp : u32 (milliseconds, low 32 bits)
```

## `SENSOR_LIST` payload

```
repeat:
  sensor_id : u16
  name_len  : u8
  name      : name_len bytes (UTF-8)
```

## `HEARTBEAT` payload

```
uptime_s : u32 (seconds since backend start)
```

## `ERROR` payload

```
code    : u16
msg_len : u16
message : msg_len bytes (UTF-8)
```

Error codes:

| Code | Name |
|------|------|
| `1` | sensor source disconnected |
| `2` | unknown metric |
| `3` | BLE unavailable |
| `4` | BLE connect failure |
| `5` | trainer control unavailable |

## `SET_TARGET_POWER` payload (client → server)

```
mode     : u8   (0 = off / free ride, 1 = ERG)
target_w : i16  (watts)
```

Setting `mode = 1` enters ERG at the given target. `mode = 0` (or target ≤ 0)
releases the effort by targeting `0 W`; the Hammer rejects FTMS `Reset`, so we
keep control and leave ERG idle instead.

## `TRAINER_STATE` payload (server → client)

```
mode     : u8   (0 = off, 1 = ERG)
target_w : i16  (last requested target)
control  : u8   (0 = unavailable, 1 = available, 2 = acquired)
```

`control` distinguishes three states:

- `0` — no writable control point discovered (ERG disabled).
- `1` — control point present but `Request Control` not yet granted.
- `2` — control granted.

Emitted on change, on connect, and once per second.

## `DEVICE_LIST` payload (server → client)

```
count : u8
repeat count times:
  kind      : u8  (0 = trainer/power meter, 1 = heart rate, 2 = cadence)
  rssi      : i8  (dBm; 0 when unknown)
  connected : u8  (0/1)
  id_len    : u8
  id        : id_len bytes   (UTF-8; SimpleBLE identifier — the selector)
  name_len  : u8
  name      : name_len bytes (UTF-8)
```

## `SCAN` payload (client → server)

Empty. Requests a one-shot BLE scan; the backend answers with `DEVICE_LIST`.

## `SELECT_DEVICE` payload (client → server)

```
kind   : u8  (0 = trainer/power meter, 1 = heart rate, 2 = cadence)
id_len : u8
id     : id_len bytes (UTF-8; a device id from DEVICE_LIST)
```

Disconnects the current device (leaving ERG off) and reconnects to the chosen one.
Selections are persisted server-side (`~/.caferide/prefs`) so they auto-reconnect
on the next launch.
