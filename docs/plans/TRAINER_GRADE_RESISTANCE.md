# Trainer grade resistance via FTMS simulation mode — implementation plan

**Status:** **Implemented** (2026-12-24) — protocol, backend/BLE worker, mock
source, renderer orchestration/UI, tests and docs are wired; real-trainer
hardware validation remains (see “What landed / remaining validation” below).
**Scope:** Make the trail's live grade change the physical resistance the smart
trainer applies (Free Ride, ERG off). ERG workouts/manual ERG keep holding the
requested watts.

## What landed / remaining validation

Landed:
- WS `MSG_SET_TRAINER_SIM = 0x11` (`grade_centi_pct: i16` LE, server clamps
  ±2000), `TRAINER_MODE_SIM = 2`, trailing `sim_grade_centi_pct` on
  `TRAINER_STATE` (4-byte legacy frames still decode), plus matching spec /
  generated protocol / docs / core client (`sendSetTrainerSimGrade`,
  `encodeSetTrainerSimGrade`).
- Backend `ControlPoint` last-write-wins desired queue for Off/ERG/SIM,
  `0x11` FTMS encoding with fixed wind `0`, `Crr` `50`, `Cw` `21`, mock SIM
  state, workout-active rejection (`ERR_WORKOUT_ACTIVE`), manual ERG override
  and OFF release (`0x05 00 00`) clearing SIM.
- Renderer `TrainerClient` owns ERG + simulation sends: grade quantized to
  integer centi-percent clamped ±20 %, immediate send on trail start / return
  from ERG / reconnect / control-state change, ≥ `0.1 %` delta and ≥ `500 ms`
  throttle, bounded ≤ `1 Hz` retry until `TRAINER_STATE` confirms
  `mode === SIM` with the current grade, synchronous cancellation on ERG/workout
  takeover, OFF release only when ERG/SIM was active/requested/pending, and
  tracking reset on disconnect/loss.
- `PixelTrail`/`FreeRideFlow` surface live grade + riding/finished/idle signals;
  `RideScreen` computes eligibility (visible, riding, connected + source
  connected, controllable trainer, not ERG, no active/paused/finished workout)
  and releases on picker/Home/leave/finish/workout takeover; `Ride again`
  re-enters SIM. `ErgPodView` shows `SIM · +3.9%` (signed one decimal) and keeps
  the ERG toggle/slider semantics (`Start ERG` from SIM).
- Unit tests: C++ FTMS/control/session/mock, renderer protocol + new
  `trainer-client.test.ts` (throttle/retry/ERG↔SIM/release/dispose), protocol
  smoke (39/39), and mock-backend Electron E2E covering UI + `TRAINER_STATE`.
- Docs updated in `docs/WORKOUT_EXPERIENCE.md` and `docs/protocol.md`.

Follow-up (2026-12-28): Settings → Ride **Trainer difficulty**
(`trainerDifficultyPct`, 50–150%, default 100%) now scales only the FTMS `0x11`
grade sent from the renderer (`TrainerClient`), clamped ±20% after scaling;
route grade/HUD/physics/workout targets stay unscaled. See
`docs/WORKOUT_EXPERIENCE.md` decision log for details.

Remaining real-hardware validation (not verifiable with the mock backend):
- Confirm the trainer advertises FTMS Feature bit 13 and accepts `0x11`
  (`80 11 01`); check rejection paths (`02` op not supported, `03` invalid
  parameter) leave the ride working and stop retries for that connection.
- Verify the trainer's supported grade range/caps (±20 % or narrower), its
  response latency, and that ERG↔SIM switching and OFF release leave the
  trainer neutral (no lingering brake) in practice.
- Check feel against the trainer's configured weight and fixed `Crr`/`Cw`
  (no rider-weight transfer in `0x11`), and compare game speed vs. trainer
  resistance on climbs/descents.

## Locked decisions

- Use the Bluetooth FTMS control point **Set Indoor Bike Simulation Parameters
  (opcode `0x11`)**. It is the standard virtual-terrain control used by virtual
  cycling apps; `0x03` (Set Target Inclination) is not universally supported and
  `0x04` (resistance level) is a fixed brake position, not real grade simulation.
- **Wind and rolling resistance are not modelled dynamically.** They are sent as
  fixed concrete constants (or effectively ignored by trainers that ignore them):
  - wind speed = `0.000 m/s`
  - `Crr` = `0.005` (encoded `50` → `0x32`)
  - `Cw` = `0.21 kg/m` (encoded `21` → `0x15`, matching our game physics' `½·ρ·CdA ≈ 0.214`)
- **Only grade is dynamic.** Grade is sent in signed `0.01 %` steps, clamped to
  `[-20 %, +20 %]` (`[-2000, +2000]` centi-percent) before encoding.
- ERG and simulation are mutually exclusive; ERG always wins while active.
- No dynamic surface changes, no wind simulation, no ANT+ FE-C implementation.
  (Trainer-difficulty scaling of the sent grade was added later as a follow-up.)
- FTMS `0x11` carries no rider weight; trainers use their own configured/default
  weight. No weight-compensation scaling in v1 (documented limitation).

## FTMS wire reference (trainer-facing)

`0x11` writes 7 bytes to the Fitness Machine Control Point, written only after
control is granted (`0x00` Request Control succeeded):

```
[0x11][wind_ms: i16 LE ×1000][grade_pct: i16 LE ×100][crr: u8 ×10000][cw: u8 ×100]
```

Examples with fixed constants `wind=0`, `crr=50`, `cw=21`:

| Grade | Bytes |
|---|---|
| 0.00 % | `11 00 00 00 00 32 15` |
| +3.90 % | `11 00 00 86 01 32 15` |
| −2.50 % | `11 00 00 06 FF 32 15` |

Success indication: `80 11 01`. Failure codes to handle: `02` op code not
supported, `03` invalid parameter, `04` operation failed, `05` control not
permitted. There is no separate "off"—other target procedures switch modes;
releasing goes back to the existing ERG-off path (`0x05 00 00`).

References: Bluetooth FTMS §4.16.2.18 / Table 4.20; FTMS control-point byte
guides and virtual-cycling physics notes (see links at end).

## 1. Wire protocol (CafeRide WebSocket, additive v1)

`docs/protocol.md`, `server/include/protocol.hpp` and
`packages/core/src/protocol.ts` stay mirrored.

- Add client → server **`MSG_SET_TRAINER_SIM = 0x11`**:
  - payload: `grade_centi_pct: i16` (signed little-endian; `+3.90 % = 390`).
  - Out-of-range values are clamped by the server to `[-2000, +2000]`.
  - Sending this enters simulation mode (subject to arbitration below).
- Extend `TRAINER_STATE` with trailing additive fields (old clients keep reading
  the first 4 bytes):
  - add `TRAINER_MODE_SIM = 2` (`0 = off, 1 = ERG, 2 = SIM`)
  - append `sim_grade_centi_pct: i16` (last requested/active sim grade; 0 otherwise)
- `SET_TARGET_POWER` (`0x05`) remains the way to enter/leave ERG. `mode = 0` or
  target ≤ 0 releases the trainer as today (sends `0x05 00 00`).
- Update `docs/protocol.md` with the new message, payload layout, mode enum and
  trailing `TRAINER_STATE` field.
- `ERR_TRAINER_CONTROL` / `ERR_WORKOUT_ACTIVE` reused for rejected sim requests.

## 2. Backend control model (`TrainerControl`, `ControlPoint`, session)

- **`TrainerControl` interface** (`server/include/trainer_control.hpp`):
  - add `sim_active()`, `sim_grade_centi_pct()`, `set_simulation(int grade_centi_pct)`.
  - keep `release_control()` as the single neutral/off path.
- **`ble::ControlPoint`** (`server/src/ble_control.cpp`):
  - generalize the single desired watt slot into a last-write-wins desired
    control request: `{ mode: Off | Erg | Sim, watts, grade_centi_pct }`.
  - track `sim_active_` + `sim_grade_centi_pct_`; add `apply_simulation(grade)`;
    clear them on `reset()`.
  - reuse the existing response handshake: clear response, write, wait for
    `80 <opcode> 01` with the existing timeout; never issue an ERG write while a
    sim response is pending (worker applies one desired command at a time).
- **Mock source** (`MockSensorSource`): implement the new methods, store sim
  mode/grade, expose through trainer state, release clears them. Keep mock power
  behaviour unchanged (ERG tracks target; otherwise existing random walk).
- **Session arbitration** (`server/src/session.cpp`):
  - `MSG_SET_TRAINER_SIM`: reject/ignore when a workout is active
    (`ERR_WORKOUT_ACTIVE`, same reason as manual ERG), reject when control is
    unavailable, otherwise `control->set_simulation(clamped_grade)`.
  - Starting/continuing a workout or manual ERG (`set_target_power`) switches the
    trainer to ERG (replaces pending sim request).
  - Workout finish/stop and `release_control()` clear sim state and send the
    existing ERG-off release (`target power 0 W`).
  - `build_trainer_state` reports `mode` + `sim_grade_centi_pct` accordingly.
- State changes continue to broadcast `TRAINER_STATE` on change and once/second.

## 3. BLE worker (`ble_source.cpp`)

- Add `send_simulation_params(trainer, svc, chr, grade_centi_pct)`:
  - encode the 7 bytes above (wind 0, clamped grade, `crr = 50`, `cw = 21`).
  - clear response → `write_control` (`Write Request` when available, else
    `Write Command`) → `await_response(0x11)`.
  - handle results:
    - `Ok` → `ctrl_.apply_simulation(grade)`.
    - `Rejected` with result `02`/`03` → mark simulation unsupported for this
      trainer/session, log once, do not keep retrying every grade change.
    - `NoResponse` / timeout → leave last confirmed state, retry only with the
      next coalesced grade update; do not block the worker indefinitely.
- `apply_trainer_targets()` replaces `apply_erg_targets()`:
  - take the latest desired control (coalesced; redundant writes skipped).
  - Off/ERG → existing `request_control` + `send_target_power` path.
  - Sim → if control not granted, request it; then send `0x11`.
- Coalescing/throttling: renderer sends coarse updates (~≥0.1 % delta, ≤~2 Hz);
  backend additionally applies only the latest queued request before writing.
- On trainer disconnect or control reset: clear sim/ERG desired state as today;
  the renderer re-sends the current sim grade once `TRAINER_STATE` shows control
  reacquired and Free Ride is active with ERG off.
- No fallback to `0x04` resistance level in v1; unsupported trainers simply keep
  riding without physical grade resistance (UI can show a subtle note later).

## 4. Renderer wiring (Free Ride → backend)

- Grade source already exists: `trail.gradePctAt(visualDistanceM)` in
  `PixelTrail` (also used by terrain slope/HUD incline).
- Track last sent grade + last send time; while:
  - Free Ride trail is active (not picker/finish/Home),
  - trainer/source connected,
  - `trainerState.mode !== TRAINER_MODE_ERG` (manual ERG off, no active workout),
  push `setTrainerSimGrade(centiPct)` via WebSocket when:
  - the first frame after ride start / reconnect / ERG→SIM transition, or
  - quantized grade changes by ≥ `0.1 %` and at least ~500 ms since last send.
  - Do not send while `mode === TRAINER_MODE_ERG` or a workout is active.
- Events:
  - Entering Free Ride / choosing a trail → send current grade immediately.
  - User turns ERG on → stop sending sim; backend switches to ERG via `0x05`.
  - User turns ERG off (or workout ends/returns to ERG-off free ride) → send
    current grade immediately to re-enter SIM.
  - Returning to trail picker / Home / leaving Ride / finish → stop and send the
    existing trainer release (mode OFF) so the trainer is left neutral, not
    holding a grade.
  - Trainers without sim support: ignore errors; ride still works visually and
    with game-side physics.
- Add client helper in `packages/core/src/client.ts` +
  `clients/renderer/src/app/telemetry.ts` / `global.d.ts` bridge if needed for
  `setTrainerSimGrade`; keep backend protocol as the transport.
- Update `ride.ts` ERG status/UI so `TRAINER_MODE_SIM` reads as sim/free-ride
  status instead of unknown, and ERG toggle still starts ERG from SIM.

## 5. Testing

- **Unit (C++):**
  - FTMS encoding: +3.90 % → `11 00 00 86 01 32 15`; −2.50 % → `11 00 00 06 FF 32 15`;
    clamping at ±20 %; wind 0 / Crr 50 / Cw 21.
  - `ControlPoint`: desired queue last-write-wins ERG↔SIM, redundant skip, reset
    clears sim, response parsing for `0x11`.
  - Session: sim rejected during active workout; manual ERG overrides sim; stop
    workout releases; mock trainer state reports `TRAINER_MODE_SIM` + grade.
- **Protocol smoke** (`scripts/protocol_smoke.mjs` + `docs/protocol.md`): new
  message roundtrip and `TRAINER_STATE` trailing field decode.
- **Electron/mock E2E:**
  - Start City Trail (grade ≈ +3.9 %) → backend trainer state shows SIM + grade
    ≈ 390; change to another trail/grade → updates throttle/coalesce.
  - Toggle manual ERG on → state ERG, sim writes stop; off → SIM resumes with
    current grade.
  - Start a workout (if applicable) → ERG owns trainer, sim ignored/rejected.
  - Return to picker/Home or finish trail → trainer state OFF (no lingering
    sim resistance).
  - Disconnect/reconnect backend → sim re-sent after reconnect.
- **Real trainer manual checklist:** confirm FTMS Feature bit 13 / accepted
  `0x11`; climb feels harder, descent lighter; check ERG↔sim switching and
  pedaling feel; verify release leaves the trainer free.

## 6. Risks / notes

- Trainers vary in supported simulated grade range and whether they support
  `0x11` at all; game physics still uses full trail grade, so feel can differ
  on capped trainers.
- FTMS `0x11` has no mass; trainer configured weight governs absolute
  resistance. Documented; optional future setting can scale grade sent.
- Response handshake is synchronous in the BLE worker; coalescing/throttling
  prevents queue backlog if a trainer is slow to indicate.
- Keep `docs/WORKOUT_EXPERIENCE.md` (physics + pop-out HUD) and `README.md`
  updated when implementation lands.

## Out of scope (future)

- Dynamic rolling resistance per surface, wind/weather, altitude air density.
- Trainer difficulty slider / grade scaling (implemented 2026-12-28 as a
  renderer-only follow-up; backend/protocol unchanged).
- Weight transfer to trainer where vendor protocols allow it.
- ANT+ FE-C track resistance fallback; resistance-level fallback for legacy
  trainers.
- Trainer-side virtual shifting.
