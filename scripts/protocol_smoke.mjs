// CafeRide end-to-end protocol smoke test.
//
// Exercises every wire feature in one pass: SENSOR_LIST, SENSOR_DATA,
// HEARTBEAT, TRAINER_STATE + ERG control, DEVICE_LIST / SCAN / SELECT_DEVICE
// (including companion-vs-trainer switch independence), workout CRUD/runner
// and ERROR frames. Works against both `--backend mock` (predictable) and the
// real BLE source (device ids discovered at runtime).
//
// Usage:
//   node scripts/protocol_smoke.mjs [ws://host:port]
//
// Exit code 0 = all applicable checks passed, 1 = at least one failed.

import { readFileSync } from "node:fs";

const url = process.argv[2] || "ws://127.0.0.1:9002";

const dec = new TextDecoder();
const enc = new TextEncoder();

// ---- protocol constants (loaded from protocol/spec.json) ------------------
const spec = JSON.parse(
  readFileSync(new URL("../protocol/spec.json", import.meta.url), "utf8")
);
const messageType = (name) => {
  const msg = spec.messageTypes[name];
  if (!msg) throw new Error(`missing message type ${name} in protocol/spec.json`);
  return msg.value;
};
const enumValue = (group, name) => {
  const entry = spec.enums[group]?.[name];
  if (!entry) throw new Error(`missing enum ${group}.${name} in protocol/spec.json`);
  return typeof entry === "number" ? entry : entry.value;
};

const MSG_SENSOR_DATA = messageType("MSG_SENSOR_DATA");
const MSG_SENSOR_LIST = messageType("MSG_SENSOR_LIST");
const MSG_HEARTBEAT = messageType("MSG_HEARTBEAT");
const MSG_ERROR = messageType("MSG_ERROR");
const MSG_SET_TARGET_POWER = messageType("MSG_SET_TARGET_POWER");
const MSG_SET_TRAINER_SIM = messageType("MSG_SET_TRAINER_SIM");
const MSG_TRAINER_STATE = messageType("MSG_TRAINER_STATE");
const MSG_DEVICE_LIST = messageType("MSG_DEVICE_LIST");
const MSG_SCAN = messageType("MSG_SCAN");
const MSG_SELECT_DEVICE = messageType("MSG_SELECT_DEVICE");
const MSG_SAVE_WORKOUT = messageType("MSG_SAVE_WORKOUT");
const MSG_DELETE_WORKOUT = messageType("MSG_DELETE_WORKOUT");
const MSG_START_WORKOUT = messageType("MSG_START_WORKOUT");
const MSG_STOP_WORKOUT = messageType("MSG_STOP_WORKOUT");
const MSG_SET_WORKOUT_PAUSED = messageType("MSG_SET_WORKOUT_PAUSED");
const MSG_WORKOUT_LIST = messageType("MSG_WORKOUT_LIST");
const MSG_WORKOUT_STATE = messageType("MSG_WORKOUT_STATE");

const MODE_OFF = enumValue("trainerModes", "TRAINER_MODE_OFF");
const MODE_ERG = enumValue("trainerModes", "TRAINER_MODE_ERG");
const MODE_SIM = enumValue("trainerModes", "TRAINER_MODE_SIM");
const CONTROL_ACQUIRED = enumValue("trainerControlStates", "TRAINER_CONTROL_ACQUIRED");
const KIND_TRAINER = enumValue("deviceKinds", "DEVICE_KIND_TRAINER");
const KIND_HR = enumValue("deviceKinds", "DEVICE_KIND_HR");
const KIND_CADENCE = enumValue("deviceKinds", "DEVICE_KIND_CADENCE");

const WS_IDLE = enumValue("workoutStatuses", "WORKOUT_STATUS_IDLE");
const WS_RUNNING = enumValue("workoutStatuses", "WORKOUT_STATUS_RUNNING");
const WS_PAUSED = enumValue("workoutStatuses", "WORKOUT_STATUS_PAUSED");
const WS_FINISHED = enumValue("workoutStatuses", "WORKOUT_STATUS_FINISHED");
const ERR_WORKOUT_ACTIVE = enumValue("errorCodes", "ERR_WORKOUT_ACTIVE");
const MODE_STEP_ERG = enumValue("workoutStepModes", "WORKOUT_STEP_MODE_ERG");
const MODE_STEP_SIM = enumValue("workoutStepModes", "WORKOUT_STEP_MODE_SIM");
const CATEGORY_GENERAL = enumValue("workoutCategories", "WORKOUT_CATEGORY_GENERAL");
const CATEGORY_MIXED = enumValue("workoutCategories", "WORKOUT_CATEGORY_MIXED");
const DIFFICULTY_MODERATE = enumValue("workoutDifficulties", "WORKOUT_DIFFICULTY_MODERATE");
const DIFFICULTY_HARD = enumValue("workoutDifficulties", "WORKOUT_DIFFICULTY_HARD");

// ---- frame helpers --------------------------------------------------------
function frame(type, payload = new Uint8Array(0)) {
  const out = new Uint8Array(3 + payload.length);
  out[0] = type;
  out[1] = payload.length & 0xff;
  out[2] = payload.length >> 8;
  out.set(payload, 3);
  return out;
}

function i16(v) {
  return new Uint8Array([v & 0xff, (v >> 8) & 0xff]);
}

function parseDeviceList(buf) {
  const count = buf[3];
  let off = 4;
  const out = [];
  for (let i = 0; i < count; i++) {
    const kind = buf[off];
    const rssi = new Int8Array(buf.buffer, buf.byteOffset + off + 1, 1)[0];
    const connected = buf[off + 2] !== 0;
    off += 3;
    const idLen = buf[off++];
    const id = dec.decode(buf.subarray(off, off + idLen));
    off += idLen;
    const nameLen = buf[off++];
    const name = dec.decode(buf.subarray(off, off + nameLen));
    off += nameLen;
    out.push({ kind, rssi, connected, id, name });
  }
  return out;
}

function pushStr(arr, s) {
  const b = enc.encode(s);
  const n = Math.min(b.length, 255);
  arr.push(n);
  for (let i = 0; i < n; i++) arr.push(b[i]);
}

function pushU16(arr, v) {
  arr.push(v & 0xff, (v >> 8) & 0xff);
}

function pushI16(arr, v) {
  const u = v & 0xffff;
  arr.push(u & 0xff, (u >> 8) & 0xff);
}

function saveWorkoutPayload(workout) {
  const p = [];
  pushStr(p, workout.id || "");
  pushStr(p, workout.name);
  const count = Math.min(workout.steps.length, 255);
  p.push(count);
  for (let i = 0; i < count; i++) {
    const s = workout.steps[i];
    const mode = s.mode === MODE_STEP_SIM ? MODE_STEP_SIM : MODE_STEP_ERG;
    pushU16(p, s.durationS);
    pushU16(p, s.startPowerW);
    pushU16(p, s.endPowerW);
    p.push(s.targetCadenceRpm & 0xff);
    p.push(mode & 0xff);
    pushI16(p, s.startGradeCentiPct ?? 0);
    pushI16(p, s.endGradeCentiPct ?? s.startGradeCentiPct ?? 0);
    pushStr(p, s.label);
  }
  // Optional trailing classification block (omitted when all defaults, so
  // legacy-shape payloads stay byte-identical). Older servers ignore it.
  const category = workout.category ?? CATEGORY_GENERAL;
  const difficulty = workout.difficulty ?? DIFFICULTY_MODERATE;
  const description = workout.description ?? "";
  if (
    category !== CATEGORY_GENERAL ||
    difficulty !== DIFFICULTY_MODERATE ||
    description.length > 0
  ) {
    p.push(category & 0xff);
    p.push(difficulty & 0xff);
    pushStr(p, description);
  }
  return new Uint8Array(p);
}

function parseWorkoutList(buf) {
  const count = buf[3];
  const end = 3 + (buf[1] | (buf[2] << 8));
  let off = 4;
  const readStr = () => {
    const n = buf[off++];
    const s = dec.decode(buf.subarray(off, off + n));
    off += n;
    return s;
  };
  const readI16 = () => {
    const v = buf[off] | (buf[off + 1] << 8);
    off += 2;
    return v >= 0x8000 ? v - 0x10000 : v;
  };
  const out = [];
  for (let i = 0; i < count; i++) {
    const id = readStr();
    const name = readStr();
    const stepCount = buf[off++];
    const steps = [];
    for (let j = 0; j < stepCount; j++) {
      const durationS = buf[off] | (buf[off + 1] << 8);
      off += 2;
      const startPowerW = buf[off] | (buf[off + 1] << 8);
      off += 2;
      const endPowerW = buf[off] | (buf[off + 1] << 8);
      off += 2;
      const targetCadenceRpm = buf[off++];
      const mode = buf[off++];
      const startGradeCentiPct = readI16();
      const endGradeCentiPct = readI16();
      const label = readStr();
      steps.push({
        label,
        durationS,
        mode,
        startPowerW,
        endPowerW,
        startGradeCentiPct,
        endGradeCentiPct,
        targetCadenceRpm,
      });
    }
    out.push({ id, name, steps });
  }
  // Additive trailing classification block: meta_count:u8, then per workout
  // category:u8, difficulty:u8, description string. Legacy frames lack it.
  if (off < end) {
    const metaCount = buf[off++];
    for (let i = 0; i < metaCount; i++) {
      if (off + 2 > end) break;
      const category = buf[off++];
      const difficulty = buf[off++];
      if (off >= end) break;
      const n = buf[off++];
      if (off + n > end) break;
      const description = dec.decode(buf.subarray(off, off + n));
      off += n;
      if (out[i]) out[i] = { ...out[i], category, difficulty, description };
    }
  }
  return out;
}

function parseWorkoutState(buf) {
  let off = 3;
  const end = 3 + (buf[1] | (buf[2] << 8));
  const status = buf[off++];
  const pauseReason = buf[off++];
  const readStr = () => {
    const n = buf[off++];
    const s = dec.decode(buf.subarray(off, off + n));
    off += n;
    return s;
  };
  const workoutId = readStr();
  const workoutName = readStr();
  const stepIndex = buf[off++];
  const stepCount = buf[off++];
  const stepLabel = readStr();
  const stepDurationS = buf[off] | (buf[off + 1] << 8);
  off += 2;
  const stepRemainingS = buf[off] | (buf[off + 1] << 8);
  off += 2;
  const targetPowerW = buf[off] | (buf[off + 1] << 8);
  off += 2;
  const targetCadenceRpm = buf[off++];
  const rd32 = () => {
    const v = (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
    off += 4;
    return v;
  };
  const totalElapsedS = rd32();
  const workoutRemainingS = rd32();
  let targetMode = MODE_STEP_ERG;
  let targetGradeCentiPct = 0;
  if (off + 3 <= end) {
    targetMode = buf[off++];
    const v = buf[off] | (buf[off + 1] << 8);
    off += 2;
    targetGradeCentiPct = v >= 0x8000 ? v - 0x10000 : v;
  }
  return {
    status,
    pauseReason,
    workoutId,
    workoutName,
    stepIndex,
    stepCount,
    stepLabel,
    stepDurationS,
    stepRemainingS,
    targetPowerW,
    targetMode,
    targetGradeCentiPct,
    targetCadenceRpm,
    totalElapsedS,
    workoutRemainingS,
  };
}

// ---- test harness ---------------------------------------------------------
const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const timers = [];
const done = (msg) => {
  console.log(msg);
  timers.forEach(clearTimeout);
  ws.close();
};

// Observed state.
let sensorList = null;
let sawData = false;
let sawHeartbeat = false;
let trainerStates = [];
let deviceLists = [];
let errors = [];
let selectedCadence = null; // { kind, id } last companion select request
let selectedTrainer = null; // { kind, id } last trainer select request
let lastTrainerState = null;
let cadenceSwitch = null;   // snapshot after switching cadence (trainer/ERG must survive)
let trainerSwitch = null;   // snapshot after switching trainer (cadence must survive)

// Workout flow observation.
let workoutLists = [];
let workoutStates = [];
let createdName = "";
let createdId = null;
let savedCreated = null;
let workoutStarted = false;
let workoutRunningObserved = false;
let pauseSent = false;
let resumeSent = false;
let pausedObserved = false;
let manualErgSent = false;
let finishedObserved = false;
let deleteSent = false;
let deletedConfirmed = false;
let simStage = 0;
let simGrade390Seen = false;
let simClampedSeen = false;
let simErgOverrideSeen = false;
let simClearedSeen = false;
let simDuringWorkoutSent = false;
let ergOffAfterRunning = false;
let leftoverCleanupDone = false;
let sawWorkoutSimMode = false;
let sawWorkoutSimRamp = false;
let sawWorkoutErgAfterSim = false;

const ws = new WebSocket(url);
ws.binaryType = "arraybuffer";

ws.onopen = () => {
  console.log(`connected to ${url}`);

  // t=1.0s — ERG on at 150 W.
  timers.push(setTimeout(() => {
    const payload = new Uint8Array([MODE_ERG, ...i16(150)]);
    console.log("→ SET_TARGET_POWER ERG 150 W");
    ws.send(frame(MSG_SET_TARGET_POWER, payload));
  }, 1000));

  // t=2.0s — request a scan.
  timers.push(setTimeout(() => {
    console.log("→ SCAN");
    ws.send(frame(MSG_SCAN));
  }, 2000));

  // t=3.0s — switch the cadence sensor (exercises the new third kind).
  // Companion switches must leave the connected trainer and ERG target alone.
  timers.push(setTimeout(() => {
    const list = deviceLists[deviceLists.length - 1];
    if (!list) return;
    const target = list.find((d) => d.kind === KIND_CADENCE && !d.connected);
    if (!target) {
      console.log("→ SELECT_DEVICE cadence skipped (no alternate cadence device)");
      return;
    }
    selectedCadence = { kind: target.kind, id: target.id };
    const id = enc.encode(target.id);
    const payload = new Uint8Array(2 + id.length);
    payload[0] = target.kind;
    payload[1] = id.length;
    payload.set(id, 2);
    console.log(`→ SELECT_DEVICE cadence ${target.id}`);
    ws.send(frame(MSG_SELECT_DEVICE, payload));
  }, 3000));

  // t=3.7s — snapshot after the companion switch.
  timers.push(setTimeout(() => {
    cadenceSwitch = {
      trainerState: lastTrainerState ? { ...lastTrainerState } : null,
      devices: (deviceLists[deviceLists.length - 1] || []).map((d) => ({ ...d })),
    };
  }, 3700));

  // t=4.0s — switch trainer: ERG should release, cadence should stay connected.
  timers.push(setTimeout(() => {
    const list = deviceLists[deviceLists.length - 1];
    if (!list) return;
    const target = list.find((d) => d.kind === KIND_TRAINER && !d.connected);
    if (!target) {
      console.log("→ SELECT_DEVICE trainer skipped (no alternate trainer device)");
      return;
    }
    selectedTrainer = { kind: target.kind, id: target.id };
    const id = enc.encode(target.id);
    const payload = new Uint8Array(2 + id.length);
    payload[0] = target.kind;
    payload[1] = id.length;
    payload.set(id, 2);
    console.log(`→ SELECT_DEVICE trainer ${target.id}`);
    ws.send(frame(MSG_SELECT_DEVICE, payload));
  }, 4000));

  // t=4.7s — snapshot after the trainer switch.
  timers.push(setTimeout(() => {
    trainerSwitch = {
      trainerState: lastTrainerState ? { ...lastTrainerState } : null,
      devices: (deviceLists[deviceLists.length - 1] || []).map((d) => ({ ...d })),
    };
  }, 4700));

  // t=5.0s — ERG off (also already off after the trainer switch).
  timers.push(setTimeout(() => {
    const payload = new Uint8Array([MODE_OFF, ...i16(0)]);
    console.log("→ SET_TARGET_POWER off");
    ws.send(frame(MSG_SET_TARGET_POWER, payload));
  }, 5000));

  // t=5.2s — select an unknown device (expect ERROR).
  timers.push(setTimeout(() => {
    const id = enc.encode("does-not-exist");
    const payload = new Uint8Array(2 + id.length);
    payload[0] = KIND_TRAINER;
    payload[1] = id.length;
    payload.set(id, 2);
    console.log("→ SELECT_DEVICE unknown (expect ERROR)");
    ws.send(frame(MSG_SELECT_DEVICE, payload));
  }, 5200));

  // t=5.5s — simulation mode at +3.90 % (grade_centi_pct = 390).
  timers.push(setTimeout(() => {
    simStage = 1;
    console.log("→ SET_TRAINER_SIM +390");
    ws.send(frame(MSG_SET_TRAINER_SIM, i16(390)));
  }, 5500));

  // t=6.0s — out-of-range grade clamps to +20 % (+2000 centi-percent).
  timers.push(setTimeout(() => {
    simStage = 2;
    console.log("→ SET_TRAINER_SIM +2500 (expect clamp +2000)");
    ws.send(frame(MSG_SET_TRAINER_SIM, i16(2500)));
  }, 6000));

  // t=6.5s — manual ERG overrides simulation.
  timers.push(setTimeout(() => {
    simStage = 3;
    console.log("→ SET_TARGET_POWER ERG 150 (overrides sim)");
    ws.send(frame(MSG_SET_TARGET_POWER, new Uint8Array([MODE_ERG, ...i16(150)])));
  }, 6500));

  // t=7.0s — release/OFF clears simulation.
  timers.push(setTimeout(() => {
    simStage = 4;
    console.log("→ SET_TARGET_POWER off (clears sim)");
    ws.send(frame(MSG_SET_TARGET_POWER, new Uint8Array([MODE_OFF, ...i16(0)])));
  }, 7000));

  // t=7.5s — create a short mixed three-step workout: ERG flat, SIM grade
  // ramp, ERG power ramp. Once the server echoes it in WORKOUT_LIST we start it.
  createdName = "Smoke " + Date.now();
  timers.push(setTimeout(() => {
    const workout = {
      id: "",
      name: createdName,
      category: CATEGORY_MIXED,
      difficulty: DIFFICULTY_HARD,
      description: "Smoke mixed session",
      steps: [
        {
          label: "Flat",
          durationS: 2,
          mode: MODE_STEP_ERG,
          startPowerW: 100,
          endPowerW: 100,
          startGradeCentiPct: 0,
          endGradeCentiPct: 0,
          targetCadenceRpm: 90,
        },
        {
          label: "Climb",
          durationS: 2,
          mode: MODE_STEP_SIM,
          startPowerW: 0,
          endPowerW: 0,
          startGradeCentiPct: 0,
          endGradeCentiPct: 800,
          targetCadenceRpm: 0,
        },
        {
          label: "Ramp",
          durationS: 2,
          mode: MODE_STEP_ERG,
          startPowerW: 100,
          endPowerW: 200,
          startGradeCentiPct: 0,
          endGradeCentiPct: 0,
          targetCadenceRpm: 0,
        },
      ],
    };
    console.log("→ SAVE_WORKOUT " + createdName);
    ws.send(frame(MSG_SAVE_WORKOUT, saveWorkoutPayload(workout)));
  }, 7500));

  // t=18.0s — finish and evaluate (6 s mixed workout + pause + cleanup).
  timers.push(setTimeout(() => evaluate(), 18000));
};

ws.onmessage = (ev) => {
  const buf = new Uint8Array(ev.data);
  const type = buf[0];
  const len = buf[1] | (buf[2] << 8);

  switch (type) {
    case MSG_SENSOR_LIST: {
      let off = 3;
      const sensors = [];
      while (off + 3 <= 3 + len) {
        const id = buf[off] | (buf[off + 1] << 8);
        const nameLen = buf[off + 2];
        off += 3;
        sensors.push({ id, name: dec.decode(buf.subarray(off, off + nameLen)) });
        off += nameLen;
      }
      sensorList = sensors;
      break;
    }
    case MSG_SENSOR_DATA:
      sawData = true;
      break;
    case MSG_HEARTBEAT:
      sawHeartbeat = true;
      break;
    case MSG_TRAINER_STATE: {
      const mode = buf[3];
      const target = buf[4] | (buf[5] << 8);
      const control = buf[6];
      const rawSimGrade = len >= 6 ? buf[7] | (buf[8] << 8) : 0;
      const simGrade = rawSimGrade >= 0x8000 ? rawSimGrade - 0x10000 : rawSimGrade;
      lastTrainerState = { mode, target, control, simGrade };
      trainerStates.push(lastTrainerState);
      if (simStage === 1 && mode === MODE_SIM && target === 0 &&
          simGrade === 390 && control === CONTROL_ACQUIRED) {
        simGrade390Seen = true;
      }
      if (simStage === 2 && mode === MODE_SIM && simGrade === 2000) {
        simClampedSeen = true;
      }
      if (simStage === 3 && mode === MODE_ERG && target === 150 && simGrade === 0) {
        simErgOverrideSeen = true;
      }
      if (simStage === 4 && mode === MODE_OFF && simGrade === 0) {
        simClearedSeen = true;
      }
      if (workoutRunningObserved && mode === MODE_OFF) ergOffAfterRunning = true;
      if (workoutRunningObserved && mode === MODE_SIM) {
        sawWorkoutSimMode = true;
        if (simGrade > 0 && simGrade <= 800) sawWorkoutSimRamp = true;
      }
      if (sawWorkoutSimMode && workoutRunningObserved && mode === MODE_ERG) {
        sawWorkoutErgAfterSim = true;
      }
      break;
    }
    case MSG_DEVICE_LIST:
      deviceLists.push(parseDeviceList(buf));
      break;
    case MSG_WORKOUT_LIST: {
      const list = parseWorkoutList(buf);
      workoutLists.push(list);
      // Remove leftovers from an earlier interrupted smoke run so the library
      // doesn't accumulate test workouts (only our "Smoke ..." names).
      if (!leftoverCleanupDone && createdName) {
        leftoverCleanupDone = true;
        for (const w of list) {
          if (w.name.startsWith("Smoke ") && w.name !== createdName) {
            const p = [];
            pushStr(p, w.id);
            ws.send(frame(MSG_DELETE_WORKOUT, new Uint8Array(p)));
          }
        }
      }
      if (!createdId) {
        const found = list.find((w) => w.name === createdName);
        if (found) {
          createdId = found.id;
          savedCreated = found;
          setTimeout(() => {
            if (workoutStarted) return;
            workoutStarted = true;
            const p = [];
            pushStr(p, createdId);
            console.log("→ START_WORKOUT " + createdId);
            ws.send(frame(MSG_START_WORKOUT, new Uint8Array(p)));
          }, 300);
        }
      }
      if (deleteSent && createdId) {
        deletedConfirmed = !list.some((w) => w.id === createdId);
      }
      break;
    }
    case MSG_WORKOUT_STATE: {
      const st = parseWorkoutState(buf);
      workoutStates.push(st);
      if (st.status === WS_RUNNING) {
        workoutRunningObserved = true;
        if (!pauseSent) {
          pauseSent = true;
          console.log("→ SET_WORKOUT_PAUSED 1");
          ws.send(frame(MSG_SET_WORKOUT_PAUSED, new Uint8Array([1])));
        }
        if (!manualErgSent) {
          manualErgSent = true;
          console.log("→ SET_TARGET_POWER 150 during workout (expect ERROR)");
          ws.send(frame(MSG_SET_TARGET_POWER, new Uint8Array([MODE_ERG, ...i16(150)])));
        }
        if (!simDuringWorkoutSent) {
          simDuringWorkoutSent = true;
          console.log("→ SET_TRAINER_SIM 500 during workout (expect ERROR)");
          ws.send(frame(MSG_SET_TRAINER_SIM, i16(500)));
        }
      }
      if (st.status === WS_PAUSED) {
        pausedObserved = true;
        if (pauseSent && !resumeSent) {
          resumeSent = true;
          setTimeout(() => {
            console.log("→ SET_WORKOUT_PAUSED 0 (resume)");
            ws.send(frame(MSG_SET_WORKOUT_PAUSED, new Uint8Array([0])));
          }, 400);
        }
      }
      if (st.status === WS_FINISHED && !finishedObserved) {
        finishedObserved = true;
        setTimeout(() => {
          if (deleteSent || !createdId) return;
          deleteSent = true;
          const p = [];
          pushStr(p, createdId);
          console.log("→ DELETE_WORKOUT " + createdId);
          ws.send(frame(MSG_DELETE_WORKOUT, new Uint8Array(p)));
        }, 400);
      }
      break;
    }
    case MSG_ERROR: {
      const code = buf[3] | (buf[4] << 8);
      const msgLen = buf[5] | (buf[6] << 8);
      errors.push({ code, message: dec.decode(buf.subarray(7, 7 + msgLen)) });
      break;
    }
  }
};

function evaluate() {
  console.log("\n── results ──────────────────────────────");

  // 1. Sensor list.
  check("SENSOR_LIST received", sensorList !== null);
  if (sensorList) {
    const names = sensorList.map((s) => s.name);
    check(
      "sensor list has the 5 fixed channels",
      ["Power", "Heart Rate", "Cadence", "Speed", "Distance"].every((n) => names.includes(n)),
      names.join(", ")
    );
  }

  // 2. Data + heartbeat.
  check("SENSOR_DATA flowed", sawData);
  check("HEARTBEAT received", sawHeartbeat);

  // 3. ERG control.
  const ergOn = trainerStates.find((s) => s.mode === MODE_ERG);
  const ergOff = trainerStates.find((s) => s.mode === MODE_OFF);
  check("TRAINER_STATE reported ERG on", !!ergOn);
  if (ergOn) {
    check("ERG target = 150 W", ergOn.target === 150, `target=${ergOn.target}`);
    check("control acquired (2)", ergOn.control === CONTROL_ACQUIRED, `control=${ergOn.control}`);
  } else {
    check("TRAINER_STATE reported off (ERG unsupported?)", !!ergOff);
  }
  check("TRAINER_STATE returned to off", !!ergOff);

  // 3b. Grade simulation (FTMS 0x11 backend path).
  check("SET_TRAINER_SIM entered SIM at grade 390", simGrade390Seen);
  check("SET_TRAINER_SIM clamps out-of-range grade to +2000", simClampedSeen);
  check("manual ERG overrides simulation", simErgOverrideSeen);
  check("release/OFF clears simulation", simClearedSeen);

  // 4. Device list + scan + independent switching.
  check("DEVICE_LIST received", deviceLists.length > 0);
  if (deviceLists.length > 0) {
    const first = deviceLists[0];
    check("device list has at least one device", first.length > 0, `${first.length} device(s)`);
    check(
      "device list reports a connected device",
      first.some((d) => d.connected)
    );
  }

  check(
    "companion switch exercised (alternate cadence)",
    !!selectedCadence,
    selectedCadence ? selectedCadence.id : "no alternate cadence device"
  );
  if (selectedCadence) {
    const devices = cadenceSwitch?.devices || [];
    const switched = devices.find(
      (d) => d.id === selectedCadence.id && d.kind === selectedCadence.kind
    );
    check("cadence switch connected the chosen device", !!switched && switched.connected);
    check(
      "cadence switch kept the trainer connected",
      devices.some((d) => d.kind === KIND_TRAINER && d.connected)
    );
    const st = cadenceSwitch?.trainerState;
    check(
      "cadence switch kept ERG on at 150 W",
      !!st && st.mode === MODE_ERG && st.target === 150 && st.control === CONTROL_ACQUIRED,
      st ? `mode=${st.mode} target=${st.target} control=${st.control}` : "no trainer state"
    );
  }

  check(
    "trainer switch exercised (alternate trainer)",
    !!selectedTrainer,
    selectedTrainer ? selectedTrainer.id : "no alternate trainer device"
  );
  if (selectedTrainer) {
    const devices = trainerSwitch?.devices || [];
    const switched = devices.find(
      (d) => d.id === selectedTrainer.id && d.kind === selectedTrainer.kind
    );
    check("trainer switch connected the chosen trainer", !!switched && switched.connected);
    const cadence =
      (selectedCadence &&
        devices.find((d) => d.id === selectedCadence.id && d.kind === selectedCadence.kind)) ||
      devices.find((d) => d.kind === KIND_CADENCE && d.connected);
    check(
      "trainer switch kept the cadence sensor connected",
      !!cadence && cadence.connected,
      cadence ? cadence.id : "no cadence device in list"
    );
    const st = trainerSwitch?.trainerState;
    check(
      "trainer switch released ERG",
      !!st && st.mode === MODE_OFF,
      st ? `mode=${st.mode} target=${st.target}` : "no trainer state"
    );
  }

  // 5. Error handling.
  check("ERROR frame received for unknown device", errors.length > 0, errors.map((e) => e.message).join("; "));

  // 6. Workouts.
  const initialList = workoutLists[0] || [];
  check("WORKOUT_LIST received", workoutLists.length > 0);
  check(
    "WORKOUT_LIST includes starter presets",
    initialList.some((w) => w.id.startsWith("preset-")),
    `${initialList.length} workout(s)`
  );
  check(
    "WORKOUT_LIST presets carry classification metadata",
    initialList.some(
      (w) =>
        w.id.startsWith("preset-") &&
        typeof w.category === "number" &&
        typeof w.difficulty === "number" &&
        typeof w.description === "string" &&
        w.description.length > 0
    ),
    `${new Set(initialList.map((w) => w.category)).size} categories`
  );
  check("SAVE_WORKOUT created the workout", !!savedCreated && savedCreated.steps.length === 3);
  check(
    "created workout round-tripped classification metadata",
    !!savedCreated &&
      savedCreated.category === CATEGORY_MIXED &&
      savedCreated.difficulty === DIFFICULTY_HARD &&
      savedCreated.description === "Smoke mixed session",
    savedCreated
      ? `cat=${savedCreated.category} diff=${savedCreated.difficulty} desc=${savedCreated.description}`
      : "missing"
  );
  if (savedCreated) {
    const [a, b, c] = savedCreated.steps;
    check(
      "created workout round-tripped (ERG flat + SIM ramp + ERG ramp)",
      a.mode === MODE_STEP_ERG &&
        a.startPowerW === 100 &&
        a.endPowerW === 100 &&
        a.targetCadenceRpm === 90 &&
        b.mode === MODE_STEP_SIM &&
        b.startGradeCentiPct === 0 &&
        b.endGradeCentiPct === 800 &&
        c.mode === MODE_STEP_ERG &&
        c.startPowerW === 100 &&
        c.endPowerW === 200,
      `${a.label}/${a.mode}/${a.startPowerW}-${a.endPowerW}W, ${b.label}/${b.mode}/${b.startGradeCentiPct}-${b.endGradeCentiPct}, ${c.label}/${c.mode}/${c.startPowerW}-${c.endPowerW}W`
    );
  }
  check("START_WORKOUT ran the workout", workoutRunningObserved);
  check(
    "WORKOUT_STATE reported running at step 0",
    workoutStates.some((s) => s.status === WS_RUNNING && s.stepIndex === 0 && s.targetMode === MODE_STEP_ERG)
  );
  check("pause reported (user)", pausedObserved);
  check(
    "workout advanced to step 1",
    workoutStates.some(
      (s) => s.stepIndex === 1 && (s.status === WS_RUNNING || s.status === WS_PAUSED)
    )
  );
  check(
    "SIM step exposed target mode + interpolated grade",
    workoutStates.some(
      (s) => s.stepIndex === 1 && s.targetMode === MODE_STEP_SIM && s.targetGradeCentiPct > 0 &&
        s.targetGradeCentiPct <= 800 && s.targetPowerW === 0
    )
  );
  check(
    "ramp target interpolated above 100 W",
    workoutStates.some((s) => s.stepIndex === 2 && s.targetMode === MODE_STEP_ERG &&
      s.targetPowerW > 100 && s.targetPowerW <= 200 && s.targetGradeCentiPct === 0)
  );
  check("trainer entered SIM mode during the SIM interval", sawWorkoutSimMode);
  check("trainer followed the SIM grade ramp", sawWorkoutSimRamp);
  check("trainer switched back from SIM to ERG for the final ramp", sawWorkoutErgAfterSim);
  check("workout reached finished", finishedObserved);
  check(
    "manual ERG blocked while workout active",
    errors.some((e) => e.code === ERR_WORKOUT_ACTIVE),
    errors.map((e) => `${e.code}:${e.message}`).join("; ")
  );
  check(
    "simulation blocked while workout active (ERR_WORKOUT_ACTIVE)",
    errors.some((e) => e.code === ERR_WORKOUT_ACTIVE && /resistance/i.test(e.message)),
    errors.map((e) => `${e.code}:${e.message}`).join("; ")
  );
  check(
    "rejected simulation during workout did not enter SIM",
    simDuringWorkoutSent && !trainerStates.some((s) => s.mode === MODE_SIM && s.simGrade === 500)
  );
  check("ERG released after workout", ergOffAfterRunning);
  check("DELETE_WORKOUT removed it from library", deletedConfirmed);

  // Summary + exit code.
  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  if (failed.length) process.exit(1);
  done("all checks passed ✓");
}

ws.onclose = () => {
  process.exit(0);
};
ws.onerror = (e) => {
  console.error("ws error", e.message || e);
  process.exit(1);
};
