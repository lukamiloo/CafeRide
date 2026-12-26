// CafeRide binary wire protocol (v2) — TypeScript decoder / encoders.
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).
//
// Wire constants (message types, error codes, trainer modes/control states,
// device kinds, metric codes/metadata, workout statuses/pause reasons) are
// generated from protocol/spec.json into protocol.generated.ts. Edit the spec
// and run `npm run protocol:gen`; do not hand-edit those values here.

import {
  MSG_SENSOR_DATA,
  MSG_SENSOR_LIST,
  MSG_HEARTBEAT,
  MSG_ERROR,
  MSG_SET_TARGET_POWER,
  MSG_TRAINER_STATE,
  MSG_DEVICE_LIST,
  MSG_SCAN,
  MSG_SELECT_DEVICE,
  MSG_SAVE_WORKOUT,
  MSG_DELETE_WORKOUT,
  MSG_START_WORKOUT,
  MSG_STOP_WORKOUT,
  MSG_SET_WORKOUT_PAUSED,
  MSG_WORKOUT_LIST,
  MSG_WORKOUT_STATE,
  MSG_SET_TRAINER_SIM,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  WORKOUT_CATEGORY_GENERAL,
  WORKOUT_DIFFICULTY_MODERATE,
} from "./protocol.generated";
import {
  normalizeWorkoutCategory,
  normalizeWorkoutDifficulty,
  workoutClassification,
} from "./workout";

export * from "./protocol.generated";

export interface SensorSample {
  sensorId: number;
  metric: number;
  value: number;
  timestampMs: number;
}

export interface SensorInfo {
  id: number;
  name: string;
}

export interface ServerError {
  code: number;
  message: string;
}

export interface TrainerState {
  mode: number; // 0 = off, 1 = ERG, 2 = SIM
  targetW: number;
  controlState: number; // 0 unavailable, 1 acquiring, 2 acquired
  simGradeCentiPct: number; // 0.01 % units; 0 unless mode = SIM
}

export interface DeviceInfo {
  kind: number; // 0 = trainer, 1 = heart rate, 2 = cadence
  rssi: number; // dBm; 0 when unknown
  connected: boolean;
  id: string;
  name: string;
}

export interface WorkoutStep {
  label: string;
  durationS: number;
  /** WORKOUT_STEP_MODE_ERG (0, default when omitted) or WORKOUT_STEP_MODE_SIM (1). */
  mode?: number;
  startPowerW: number;
  endPowerW: number;
  /** SIM target gradient in 0.01 % units (-2000..+2000); ignored for ERG. */
  startGradeCentiPct?: number;
  endGradeCentiPct?: number;
  targetCadenceRpm: number; // 0 = no cue
}

export interface Workout {
  id: string;
  name: string;
  steps: WorkoutStep[];
  /** WORKOUT_CATEGORY_* classification; omitted/unknown reads as GENERAL. */
  category?: number;
  /** WORKOUT_DIFFICULTY_* classification; omitted/unknown reads as MODERATE. */
  difficulty?: number;
  /** Optional short focus/outcome text (max 160 UTF-8 bytes). */
  description?: string;
}

export interface WorkoutState {
  status: number; // WORKOUT_STATUS_*
  pauseReason: number; // WORKOUT_PAUSE_*
  workoutId: string;
  workoutName: string;
  stepIndex: number;
  stepCount: number;
  stepLabel: string;
  stepDurationS: number;
  stepRemainingS: number;
  targetPowerW: number; // ERG current interpolated target; 0 for SIM steps
  targetMode: number; // WORKOUT_STEP_MODE_ERG | WORKOUT_STEP_MODE_SIM
  targetGradeCentiPct: number; // SIM current interpolated grade (0.01 % units); 0 for ERG
  targetCadenceRpm: number;
  totalElapsedS: number;
  workoutRemainingS: number;
}

export interface DecodedMessage {
  type: number;
  samples: SensorSample[];
  sensors: SensorInfo[];
  uptimeS: number | null;
  trainerState: TrainerState | null;
  error: ServerError | null;
  devices: DeviceInfo[];
  workouts: Workout[];
  workoutState: WorkoutState | null;
}

const textDecoder = new TextDecoder();

// Decode one complete application frame (the bytes AFTER the WebSocket
// framing has been stripped by the browser).
export function decodeFrame(bytes: ArrayBuffer): DecodedMessage | null {
  const view = new DataView(bytes);
  if (view.byteLength < 3) return null;

  const type = view.getUint8(0);
  const len = view.getUint16(1, true); // little-endian

  if (view.byteLength < 3 + len) return null;

  const msg: DecodedMessage = {
    type,
    samples: [],
    sensors: [],
    uptimeS: null,
    trainerState: null,
    error: null,
    devices: [],
    workouts: [],
    workoutState: null,
  };
  const end = 3 + len;

  const readStr = (off: number): [string, number] | null => {
    if (off + 1 > end) return null;
    const n = view.getUint8(off);
    if (off + 1 + n > end) return null;
    return [textDecoder.decode(new Uint8Array(bytes, off + 1, n)), off + 1 + n];
  };

  switch (type) {
    case MSG_SENSOR_DATA: {
      // repeated [sensor_id:u16][metric:u8][value:f32][timestamp:u32]
      let offset = 3;
      // A record occupies 11 bytes; require the whole record to be present.
      while (offset + 11 <= end) {
        msg.samples.push({
          sensorId: view.getUint16(offset, true),
          metric: view.getUint8(offset + 2),
          value: view.getFloat32(offset + 3, true),
          timestampMs: view.getUint32(offset + 7, true),
        });
        offset += 11;
      }
      break;
    }

    case MSG_SENSOR_LIST: {
      // repeated [sensor_id:u16][name_len:u8][name: UTF-8 bytes]
      let offset = 3;
      while (offset + 3 <= end) {
        const id = view.getUint16(offset, true);
        const nameLen = view.getUint8(offset + 2);
        offset += 3;
        if (offset + nameLen > end) break;
        const name = textDecoder.decode(new Uint8Array(bytes, offset, nameLen));
        msg.sensors.push({ id, name });
        offset += nameLen;
      }
      break;
    }

    case MSG_HEARTBEAT: {
      if (len >= 4) msg.uptimeS = view.getUint32(3, true);
      break;
    }

    case MSG_TRAINER_STATE: {
      // payload: mode:u8, target_w:i16, control:u8, [sim_grade_centi_pct:i16]
      // The trailing sim grade is additive: 4-byte payloads decode as 0.
      if (len >= 4) {
        msg.trainerState = {
          mode: view.getUint8(3),
          targetW: view.getInt16(4, true),
          controlState: view.getUint8(6),
          simGradeCentiPct: len >= 6 ? view.getInt16(7, true) : 0,
        };
      }
      break;
    }

    case MSG_ERROR: {
      if (len >= 4) {
        const code = view.getUint16(3, true);
        const msgLen = view.getUint16(5, true);
        const available = Math.min(msgLen, end - 7);
        msg.error = {
          code,
          message: textDecoder.decode(new Uint8Array(bytes, 7, available)),
        };
      }
      break;
    }

    case MSG_DEVICE_LIST: {
      // count:u8, then per device: kind:u8, rssi:i8, connected:u8,
      // id_len:u8, id:bytes, name_len:u8, name:bytes
      if (len < 1) break;
      const count = view.getUint8(3);
      let offset = 4;
      for (let i = 0; i < count; ++i) {
        if (offset + 3 > end) break;
        const kind = view.getUint8(offset);
        const rssi = view.getInt8(offset + 1);
        const connected = view.getUint8(offset + 2) !== 0;
        offset += 3;
        if (offset + 1 > end) break;
        const idLen = view.getUint8(offset);
        offset += 1;
        if (offset + idLen > end) break;
        const id = textDecoder.decode(new Uint8Array(bytes, offset, idLen));
        offset += idLen;
        if (offset + 1 > end) break;
        const nameLen = view.getUint8(offset);
        offset += 1;
        if (offset + nameLen > end) break;
        const name = textDecoder.decode(new Uint8Array(bytes, offset, nameLen));
        offset += nameLen;
        msg.devices.push({ kind, rssi, connected, id, name });
      }
      break;
    }

    case MSG_WORKOUT_LIST: {
      // count:u8, then per workout: id_str, name_str, step_count:u8, steps.
      if (len < 1) break;
      const count = view.getUint8(3);
      let off = 4;
      for (let i = 0; i < count; ++i) {
        const idR = readStr(off);
        if (!idR) break;
        off = idR[1];
        const nameR = readStr(off);
        if (!nameR) break;
        off = nameR[1];
        if (off + 1 > end) break;
        const stepCount = view.getUint8(off++);
        const steps: WorkoutStep[] = [];
        let ok = true;
        for (let j = 0; j < stepCount; ++j) {
          // v2 step: duration:u16, start_w:u16, end_w:u16, cadence:u8,
          // mode:u8, start_grade:i16, end_grade:i16, label_str.
          if (off + 12 > end) {
            ok = false;
            break;
          }
          const durationS = view.getUint16(off, true);
          off += 2;
          const startPowerW = view.getUint16(off, true);
          off += 2;
          const endPowerW = view.getUint16(off, true);
          off += 2;
          const targetCadenceRpm = view.getUint8(off);
          off += 1;
          const mode = view.getUint8(off);
          off += 1;
          const startGradeCentiPct = view.getInt16(off, true);
          off += 2;
          const endGradeCentiPct = view.getInt16(off, true);
          off += 2;
          const labelR = readStr(off);
          if (!labelR) {
            ok = false;
            break;
          }
          off = labelR[1];
          steps.push({
            label: labelR[0],
            durationS,
            mode,
            startPowerW,
            endPowerW,
            startGradeCentiPct,
            endGradeCentiPct,
            targetCadenceRpm,
          });
        }
        if (!ok) break;
        msg.workouts.push({ id: idR[0], name: nameR[0], steps });
      }
      // Optional trailing classification block (additive): meta_count:u8, then
      // per workout category:u8, difficulty:u8, description string. Legacy
      // frames end after the step records and keep safe defaults below.
      if (off < end) {
        const metaCount = view.getUint8(off++);
        for (let i = 0; i < metaCount; ++i) {
          if (off + 2 > end) break;
          const category = view.getUint8(off);
          const difficulty = view.getUint8(off + 1);
          off += 2;
          const descR = readStr(off);
          if (!descR) break;
          off = descR[1];
          const target = msg.workouts[i];
          if (target) {
            target.category = category;
            target.difficulty = difficulty;
            target.description = descR[0];
          }
        }
      }
      for (const w of msg.workouts) {
        w.category = normalizeWorkoutCategory(w.category);
        w.difficulty = normalizeWorkoutDifficulty(w.difficulty);
        if (typeof w.description !== "string") w.description = "";
      }
      break;
    }

    case MSG_WORKOUT_STATE: {
      let off = 3;
      if (off + 2 > end) break;
      const status = view.getUint8(off);
      off += 1;
      const pauseReason = view.getUint8(off);
      off += 1;
      const idR = readStr(off);
      if (!idR) break;
      off = idR[1];
      const nameR = readStr(off);
      if (!nameR) break;
      off = nameR[1];
      if (off + 2 > end) break;
      const stepIndex = view.getUint8(off);
      off += 1;
      const stepCount = view.getUint8(off);
      off += 1;
      const labelR = readStr(off);
      if (!labelR) break;
      off = labelR[1];
      if (off + 15 > end) break;
      const stepDurationS = view.getUint16(off, true);
      off += 2;
      const stepRemainingS = view.getUint16(off, true);
      off += 2;
      const targetPowerW = view.getUint16(off, true);
      off += 2;
      const targetCadenceRpm = view.getUint8(off);
      off += 1;
      const totalElapsedS = view.getUint32(off, true);
      off += 4;
      const workoutRemainingS = view.getUint32(off, true);
      off += 4;
      // v2 trailing target fields: target_mode:u8, target_grade_centi_pct:i16.
      // Older 4-field-layout payloads decode with ERG / 0 grade defaults.
      let targetMode: number = WORKOUT_STEP_MODE_ERG;
      let targetGradeCentiPct = 0;
      if (off + 3 <= end) {
        targetMode = view.getUint8(off);
        targetGradeCentiPct = view.getInt16(off + 1, true);
      }
      msg.workoutState = {
        status,
        pauseReason,
        workoutId: idR[0],
        workoutName: nameR[0],
        stepIndex,
        stepCount,
        stepLabel: labelR[0],
        stepDurationS,
        stepRemainingS,
        targetPowerW,
        targetMode,
        targetGradeCentiPct,
        targetCadenceRpm,
        totalElapsedS,
        workoutRemainingS,
      };
      break;
    }
  }

  return msg;
}

// Build a SET_TARGET_POWER frame: mode 0 = off, mode 1 = ERG at watts.
export function encodeSetTargetPower(mode: number, watts: number): Uint8Array {
  const out = new Uint8Array(7);
  out[0] = MSG_SET_TARGET_POWER;
  out[1] = 4; // payload length (little-endian u16)
  out[2] = 0;
  out[3] = mode & 0xff;
  out[4] = watts & 0xff;
  out[5] = (watts >> 8) & 0xff;
  out[6] = 0;
  return out;
}

// Build a SET_TRAINER_SIM frame: grade_centi_pct:i16 LE (0.01 % units).
// Payload is exactly 2 bytes (no trailing pad), clamped to [-2000, +2000].
export function encodeSetTrainerSimGrade(gradeCentiPct: number): Uint8Array {
  const clamped = Math.max(-2000, Math.min(2000, Math.trunc(gradeCentiPct)));
  const raw = clamped & 0xffff;
  const out = new Uint8Array(5);
  out[0] = MSG_SET_TRAINER_SIM;
  out[1] = 2; // payload length (little-endian u16)
  out[2] = 0;
  out[3] = raw & 0xff;
  out[4] = (raw >> 8) & 0xff;
  return out;
}

// Build a SCAN frame (no payload).
export function encodeScan(): Uint8Array {
  return new Uint8Array([MSG_SCAN, 0, 0]);
}

// Build a SELECT_DEVICE frame: kind:u8, id_len:u8, id:bytes.
export function encodeSelectDevice(kind: number, id: string): Uint8Array {
  const idBytes = new TextEncoder().encode(id);
  const out = new Uint8Array(5 + idBytes.length);
  out[0] = MSG_SELECT_DEVICE;
  out[1] = (2 + idBytes.length) & 0xff; // payload length (little-endian u16)
  out[2] = ((2 + idBytes.length) >> 8) & 0xff;
  out[3] = kind & 0xff;
  out[4] = idBytes.length & 0xff;
  out.set(idBytes, 5);
  return out;
}

// ---- Workout frame encoders -------------------------------------------------

const utf8Encoder = new TextEncoder();

function pushStr(p: number[], s: string): void {
  const b = utf8Encoder.encode(s);
  const n = Math.min(b.length, 255);
  p.push(n);
  for (let i = 0; i < n; ++i) p.push(b[i]);
}

function pushU16(p: number[], v: number): void {
  p.push(v & 0xff, (v >> 8) & 0xff);
}

function pushI16(p: number[], v: number): void {
  const n = Math.max(-32768, Math.min(32767, Math.round(Number.isFinite(v) ? v : 0)));
  p.push(n & 0xff, (n >> 8) & 0xff);
}

function buildFrame(type: number, payload: number[]): Uint8Array {
  const out = new Uint8Array(3 + payload.length);
  out[0] = type;
  out[1] = payload.length & 0xff;
  out[2] = (payload.length >> 8) & 0xff;
  out.set(payload, 3);
  return out;
}

// SAVE_WORKOUT: id ("" = create), name, then steps, then an optional trailing
// classification block (category:u8, difficulty:u8, description string).
// Blocks that are entirely defaults are omitted so legacy frames stay
// byte-identical; older servers simply ignore trailing bytes.
export function encodeSaveWorkout(workout: Workout): Uint8Array {
  const p: number[] = [];
  pushStr(p, workout.id);
  pushStr(p, workout.name);
  const count = Math.min(workout.steps.length, 255);
  p.push(count);
  for (let i = 0; i < count; ++i) {
    const s = workout.steps[i];
    const mode = s.mode === WORKOUT_STEP_MODE_SIM ? WORKOUT_STEP_MODE_SIM : WORKOUT_STEP_MODE_ERG;
    pushU16(p, s.durationS);
    pushU16(p, s.startPowerW);
    pushU16(p, s.endPowerW);
    p.push(s.targetCadenceRpm & 0xff);
    p.push(mode & 0xff);
    pushI16(p, s.startGradeCentiPct ?? 0);
    pushI16(p, s.endGradeCentiPct ?? s.startGradeCentiPct ?? 0);
    pushStr(p, s.label);
  }
  const meta = workoutClassification(workout);
  const hasMeta =
    meta.category !== WORKOUT_CATEGORY_GENERAL ||
    meta.difficulty !== WORKOUT_DIFFICULTY_MODERATE ||
    meta.description.length > 0;
  if (hasMeta) {
    p.push(meta.category & 0xff);
    p.push(meta.difficulty & 0xff);
    pushStr(p, meta.description);
  }
  return buildFrame(MSG_SAVE_WORKOUT, p);
}

export function encodeDeleteWorkout(id: string): Uint8Array {
  const p: number[] = [];
  pushStr(p, id);
  return buildFrame(MSG_DELETE_WORKOUT, p);
}

export function encodeStartWorkout(id: string): Uint8Array {
  const p: number[] = [];
  pushStr(p, id);
  return buildFrame(MSG_START_WORKOUT, p);
}

export function encodeStopWorkout(): Uint8Array {
  return buildFrame(MSG_STOP_WORKOUT, []);
}

export function encodeSetWorkoutPaused(paused: boolean): Uint8Array {
  return buildFrame(MSG_SET_WORKOUT_PAUSED, [paused ? 1 : 0]);
}
