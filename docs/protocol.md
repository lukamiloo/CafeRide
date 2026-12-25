# CafeRide wire protocol (v1)

This is the canonical human-readable payload reference for the binary
WebSocket protocol. Wire constants (message types, error codes, trainer modes
and control states, device kinds, metric codes/metadata, workout statuses and
pause reasons) live in the single machine-readable source:

- `protocol/spec.json` — canonical wire constants (edit this, not the mirrors)

Generated from that spec by the zero-dependency Node script
`scripts/gen_protocol.mjs`:

- `server/include/protocol_generated.hpp` — C++ constants (included by
  `server/include/protocol.hpp`)
- `packages/core/src/protocol.generated.ts` — TypeScript constants (re-exported
  by `packages/core/src/protocol.ts`)

Run `npm run protocol:gen` after changing `protocol/spec.json`;
`npm run protocol:check` (also run by `scripts/dev.sh` before builds) fails if
the generated files are stale. The end-to-end smoke test
(`scripts/protocol_smoke.mjs`) loads its constants directly from
`protocol/spec.json` and exercises the full protocol against a running
backend, so wire-level drift fails loudly.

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
| `0x0A` | `0a` | client → server | `SAVE_WORKOUT` |
| `0x0B` | `0b` | client → server | `DELETE_WORKOUT` |
| `0x0C` | `0c` | client → server | `START_WORKOUT` |
| `0x0D` | `0d` | client → server | `STOP_WORKOUT` |
| `0x0E` | `0e` | client → server | `SET_WORKOUT_PAUSED` |
| `0x0F` | `0f` | server → client | `WORKOUT_LIST` |
| `0x10` | `10` | server → client | `WORKOUT_STATE` |
| `0x11` | `11` | client → server | `SET_TRAINER_SIM` |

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
| `5` | trainer control unavailable or rejected (ERG / simulation) |
| `6` | invalid workout definition |
| `7` | workout not found |
| `8` | workout active (manual ERG and simulation blocked) |

## `SET_TARGET_POWER` payload (client → server)

```
mode     : u8   (0 = off / free ride, 1 = ERG)
target_w : i16  (watts)
```

Setting `mode = 1` enters ERG at the given target. `mode = 0` (or target ≤ 0)
releases the effort by targeting `0 W`; the Hammer rejects FTMS `Reset`, so we
keep control and leave ERG idle instead. Entering ERG also switches the trainer
out of simulation mode; OFF/release sends `0x05 00 00` so a simulated grade is
not left behind.

## `SET_TRAINER_SIM` payload (client → server)

```
grade_centi_pct : i16  (signed little-endian, 0.01 % units; +3.90 % = 390)
```

Requests virtual grade simulation mode (`TRAINER_MODE_SIM`) for free rides.
The backend clamps out-of-range grades to `[-2000, +2000]` (±20 %) and enters
simulation via the FTMS Set Indoor Bike Simulation Parameters control point
(`0x11`, with fixed concrete wind `0`, `Crr` `0.005`, `Cw` `0.21`; only grade
is dynamic). Sending this command switches the trainer from OFF or manual ERG
into SIM; a later manual ERG (`SET_TARGET_POWER`) or release (`mode = 0`)
switches back to ERG/OFF.

Rejections:

- While a workout is active (running or paused), the request is rejected with
  `ERROR` code `8` (`workout active; stop the workout to control trainer
  resistance`); the workout owns the ERG target.
- Missing control point / unavailable trainer control returns `ERROR` code `5`
  with the same wording as manual ERG control.

## `TRAINER_STATE` payload (server → client)

```
mode                : u8   (0 = off, 1 = ERG, 2 = SIM)
target_w            : i16  (last requested target; 0 unless mode = ERG)
control             : u8   (0 = unavailable, 1 = available, 2 = acquired)
sim_grade_centi_pct : i16  (0.01 % units; 0 unless mode = SIM)
```

`mode` values: `0` off/free ride (resistance released), `1` ERG at target power,
`2` simulation at `sim_grade_centi_pct`. Old clients that read only the first
four payload bytes remain compatible; the trailing `sim_grade_centi_pct` field
is additive (payload length 6, 9-byte frame) and defaults to `0` when absent.
ERG takes precedence over SIM when reporting state.

`control` distinguishes three states:

- `0` — no writable control point discovered (ERG/simulation disabled).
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

Selecting a trainer disconnects it, leaving ERG off. Selecting HR or cadence
reconnects only that companion slot; a connected trainer, its ERG target and
the other companion stay untouched. Selections are persisted server-side
(`~/.caferide/prefs`) so they auto-reconnect on the next launch.

## Workouts

A workout is an ordered list of steps; each step has a duration, a target power
range (`start_power_w` → `end_power_w`, equal for a flat step; the runner
interpolates linearly for a ramp) and an optional advisory cadence cue. The
workout library is owned by the server (`~/.caferide/workouts`, seeded once with
starter presets) and broadcast to every client.

Step encoding (used by `SAVE_WORKOUT` and `WORKOUT_LIST`):

```
duration_s        : u16
start_power_w     : u16
end_power_w       : u16
target_cadence    : u8   (0 = no cue)
label_len         : u8
label             : bytes (UTF-8)
```

Strings in workout frames are length-prefixed UTF-8 (`len:u8, bytes`).

### `SAVE_WORKOUT` payload (client → server)

```
id_len    : u8   (0 = create; non-empty = update an existing workout)
id        : bytes
name_len  : u8
name      : bytes
step_count: u8
steps     : step_count × step encoding
```

Invalid definitions → `ERROR` code 6; unknown id → code 7. On success the server
persists and broadcasts `WORKOUT_LIST`.

### `DELETE_WORKOUT` payload (client → server)

```
id_len : u8
id     : bytes
```

On success the server persists and broadcasts `WORKOUT_LIST`.

### `START_WORKOUT` payload (client → server)

```
id_len : u8
id     : bytes
```

Starts the saved workout (replacing any active one). Requires an ERG-capable
trainer control point; otherwise `ERROR` code 5. Starting releases the manual
ERG lock until the workout stops or finishes.

### `STOP_WORKOUT` payload (client → server)

Empty. Stops the active workout and releases resistance (ERG off).

### `SET_WORKOUT_PAUSED` payload (client → server)

```
paused : u8  (0 = resume, 1 = pause)
```

Manual pause/resume. The workout also auto-pauses while the trainer is
disconnected or ERG control is unavailable, and resumes when ready.

While a workout is active (running or paused), `SET_TARGET_POWER` and
`SET_TRAINER_SIM` are rejected with `ERROR` code 8 — the workout owns the ERG
target and sim requests are ignored until it stops or finishes. Manual ERG is
rejected with `workout active; stop the workout to control ERG manually`; sim
is rejected with `workout active; stop the workout to control trainer
resistance`.

### `WORKOUT_LIST` payload (server → client)

```
count : u8
repeat count times:
  id_len     : u8
  id         : bytes
  name_len   : u8
  name       : bytes
  step_count : u8
  steps      : step_count × step encoding
```

Sent on connect and after any save/delete.

### `WORKOUT_STATE` payload (server → client)

```
status             : u8  (0 idle, 1 running, 2 paused, 3 finished)
pause_reason       : u8  (0 none, 1 user, 2 trainer)
workout_id_len     : u8
workout_id         : bytes
workout_name_len   : u8
workout_name       : bytes
step_index         : u8  (0-based)
step_count         : u8
step_label_len     : u8
step_label         : bytes
step_duration_s    : u16
step_remaining_s   : u16
target_power_w     : u16 (current interpolated target)
target_cadence_rpm : u8
total_elapsed_s    : u32
workout_remaining_s: u32
```

Sent on every state change, once per second while running, and to each client on
connect. On natural completion the status becomes `3` (finished) and ERG is
released; the next start or stop resets to `0` (idle).
