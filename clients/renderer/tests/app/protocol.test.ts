import { describe, expect, it } from "vitest";
import {
  DEVICE_KIND_HR,
  DEVICE_KIND_TRAINER,
  ERR_BLE_CONNECT,
  METRIC_HEART_RATE,
  METRIC_POWER,
  MSG_DEVICE_LIST,
  MSG_DELETE_WORKOUT,
  MSG_ERROR,
  MSG_HEARTBEAT,
  MSG_SAVE_WORKOUT,
  MSG_SCAN,
  MSG_SELECT_DEVICE,
  MSG_SENSOR_DATA,
  MSG_SENSOR_LIST,
  MSG_SET_TARGET_POWER,
  MSG_SET_TRAINER_SIM,
  MSG_SET_WORKOUT_PAUSED,
  MSG_START_WORKOUT,
  MSG_STOP_WORKOUT,
  MSG_TRAINER_STATE,
  MSG_WORKOUT_LIST,
  MSG_WORKOUT_STATE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  TRAINER_MODE_SIM,
  WORKOUT_CATEGORY_BASE,
  WORKOUT_CATEGORY_CLIMB,
  WORKOUT_CATEGORY_GENERAL,
  WORKOUT_CATEGORY_THRESHOLD,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
  WORKOUT_PAUSE_USER,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  decodeFrame,
  encodeDeleteWorkout,
  encodeSaveWorkout,
  encodeScan,
  encodeSelectDevice,
  encodeSetTargetPower,
  encodeSetTrainerSimGrade,
  encodeSetWorkoutPaused,
  encodeStartWorkout,
  encodeStopWorkout,
  type DecodedMessage,
  type Workout,
} from "@caferide/core";

// ---- Hex helpers -----------------------------------------------------------

function bytesFromHex(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) throw new Error(`odd hex length: ${hex}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) throw new Error(`bad hex byte at ${i}: ${hex}`);
    out[i] = byte;
  }
  return out;
}

function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function decodeHex(hex: string): DecodedMessage | null {
  return decodeFrame(toBuffer(bytesFromHex(hex)));
}

// ---- Golden vectors --------------------------------------------------------
// Frames are [type:u8][len:u16 LE][payload]. All multi-byte fields are LE.

const SENSOR_DATA_HEX = "01160001000000007a4315cd5b070200010000b542e8030000";
const SENSOR_LIST_HEX = "020d000100024852020105506f776572";
const HEARTBEAT_HEX = "03040004030201";
const ERROR_HEX = "040e0004000a006e6f20747261696e6572";
const SET_TARGET_POWER_HEX = "05040001fa0000";
const TRAINER_STATE_HEX = "06040001fa0002";
const DEVICE_LIST_HEX =
  "0720000200ce010254310648616d6d657201c4000448522d3109506f6c617220483130";
const SCAN_HEX = "080000";
const SELECT_DEVICE_HEX = "09040000025431";
// Shared payload: workout { id: "", name: "Café", steps: [Warm up 300s 100->150W @90,
// Étape 60s 200->200W @0] } with UTF-8 strings and v2 step fields (mode + grades).
const WORKOUT_PAYLOAD_HEX =
  "010005436166c3a9022c01640096005a0000000000075761726d2075703c00c800c80000000000000006c38974617065";
// SAVE_WORKOUT has no outer workout count: id, name, step_count, steps.
const SAVE_WORKOUT_HEX = `0a2f00${WORKOUT_PAYLOAD_HEX.slice(2)}`;
const DELETE_WORKOUT_HEX = "0b0300027731";
const START_WORKOUT_HEX = "0c0300027731";
const STOP_WORKOUT_HEX = "0d0000";
const PAUSE_WORKOUT_HEX = "0e010001";
const WORKOUT_LIST_HEX = `0f3000${WORKOUT_PAYLOAD_HEX}`;
const WORKOUT_STATE_HEX =
  "102e0002010277310a53776565742053706f740103095468726573686f6c642c017800f5005abc020000d2040000000000";
// Pre-v2 WORKOUT_STATE payload (no trailing target_mode/grade) still decodes.
const WORKOUT_STATE_LEGACY_HEX =
  "102b0002010277310a53776565742053706f740103095468726573686f6c642c017800f5005abc020000d2040000";
const SET_TRAINER_SIM_HEX = "1102008601";
// TRAINER_STATE with trailing sim_grade_centi_pct = 390 (0x86 0x01), mode SIM.
const TRAINER_STATE_SIM_HEX = "060600020000028601";

// Default classification (General / Moderate / no description) keeps legacy
// frames byte-identical: encodeSaveWorkout omits an all-default metadata block.
const GOLDEN_WORKOUT: Workout = {
  id: "",
  name: "Café",
  category: WORKOUT_CATEGORY_GENERAL,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
  description: "",
  steps: [
    {
      label: "Warm up",
      durationS: 300,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 100,
      endPowerW: 150,
      startGradeCentiPct: 0,
      endGradeCentiPct: 0,
      targetCadenceRpm: 90,
    },
    {
      label: "Étape",
      durationS: 60,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 200,
      endPowerW: 200,
      startGradeCentiPct: 0,
      endGradeCentiPct: 0,
      targetCadenceRpm: 0,
    },
  ],
};

const ALL_GOLDENS: Array<{ type: number; name: string; hex: string }> = [
  { type: MSG_SENSOR_DATA, name: "SENSOR_DATA", hex: SENSOR_DATA_HEX },
  { type: MSG_SENSOR_LIST, name: "SENSOR_LIST", hex: SENSOR_LIST_HEX },
  { type: MSG_HEARTBEAT, name: "HEARTBEAT", hex: HEARTBEAT_HEX },
  { type: MSG_ERROR, name: "ERROR", hex: ERROR_HEX },
  { type: MSG_SET_TARGET_POWER, name: "SET_TARGET_POWER", hex: SET_TARGET_POWER_HEX },
  { type: MSG_TRAINER_STATE, name: "TRAINER_STATE", hex: TRAINER_STATE_HEX },
  { type: MSG_DEVICE_LIST, name: "DEVICE_LIST", hex: DEVICE_LIST_HEX },
  { type: MSG_SCAN, name: "SCAN", hex: SCAN_HEX },
  { type: MSG_SELECT_DEVICE, name: "SELECT_DEVICE", hex: SELECT_DEVICE_HEX },
  { type: MSG_SAVE_WORKOUT, name: "SAVE_WORKOUT", hex: SAVE_WORKOUT_HEX },
  { type: MSG_DELETE_WORKOUT, name: "DELETE_WORKOUT", hex: DELETE_WORKOUT_HEX },
  { type: MSG_START_WORKOUT, name: "START_WORKOUT", hex: START_WORKOUT_HEX },
  { type: MSG_STOP_WORKOUT, name: "STOP_WORKOUT", hex: STOP_WORKOUT_HEX },
  { type: MSG_SET_WORKOUT_PAUSED, name: "SET_WORKOUT_PAUSED", hex: PAUSE_WORKOUT_HEX },
  { type: MSG_WORKOUT_LIST, name: "WORKOUT_LIST", hex: WORKOUT_LIST_HEX },
  { type: MSG_WORKOUT_STATE, name: "WORKOUT_STATE", hex: WORKOUT_STATE_HEX },
  { type: MSG_SET_TRAINER_SIM, name: "SET_TRAINER_SIM", hex: SET_TRAINER_SIM_HEX },
];

describe("protocol constants", () => {
  it("maps the 17 message types to 0x01..0x11", () => {
    expect([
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
    ]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it("pins the enum values used by the golden vectors", () => {
    expect(ERR_BLE_CONNECT).toBe(4);
    expect(TRAINER_MODE_ERG).toBe(1);
    expect(TRAINER_MODE_SIM).toBe(2);
    expect(TRAINER_CONTROL_ACQUIRED).toBe(2);
    expect(DEVICE_KIND_TRAINER).toBe(0);
    expect(DEVICE_KIND_HR).toBe(1);
    expect(METRIC_POWER).toBe(0);
    expect(METRIC_HEART_RATE).toBe(1);
    expect(WORKOUT_STATUS_PAUSED).toBe(2);
    expect(WORKOUT_PAUSE_USER).toBe(1);
    expect(WORKOUT_STEP_MODE_ERG).toBe(0);
    expect(WORKOUT_STEP_MODE_SIM).toBe(1);
  });
});

describe("golden vectors decode for every message type", () => {
  it("covers 0x01..0x11 with well-formed frames", () => {
    expect(ALL_GOLDENS).toHaveLength(17);
    for (const golden of ALL_GOLDENS) {
      const bytes = bytesFromHex(golden.hex);
      expect(bytes[0]).toBe(golden.type);
      const declaredLen = bytes[1] | (bytes[2] << 8);
      expect(bytes.length).toBe(3 + declaredLen);
      const msg = decodeFrame(toBuffer(bytes));
      expect(msg, golden.name).not.toBeNull();
      expect(msg?.type).toBe(golden.type);
      expect(Array.isArray(msg?.samples)).toBe(true);
      expect(Array.isArray(msg?.sensors)).toBe(true);
      expect(Array.isArray(msg?.devices)).toBe(true);
      expect(Array.isArray(msg?.workouts)).toBe(true);
    }
  });

  it("decodes SENSOR_DATA records (sensor id, metric, f32 value, u32 timestamp)", () => {
    const msg = decodeHex(SENSOR_DATA_HEX);
    expect(msg).toEqual({
      type: MSG_SENSOR_DATA,
      samples: [
        { sensorId: 1, metric: 0, value: 250, timestampMs: 123456789 },
        { sensorId: 2, metric: 1, value: 90.5, timestampMs: 1000 },
      ],
      sensors: [],
      uptimeS: null,
      trainerState: null,
      error: null,
      devices: [],
      workouts: [],
      workoutState: null,
    });
  });

  it("decodes SENSOR_LIST records", () => {
    const msg = decodeHex(SENSOR_LIST_HEX);
    expect(msg?.sensors).toEqual([
      { id: 1, name: "HR" },
      { id: 258, name: "Power" },
    ]);
  });

  it("decodes HEARTBEAT uptime", () => {
    expect(decodeHex(HEARTBEAT_HEX)?.uptimeS).toBe(0x01020304);
  });

  it("decodes ERROR code and UTF-8 message", () => {
    const msg = decodeHex(ERROR_HEX);
    expect(msg?.error).toEqual({ code: 4, message: "no trainer" });
  });

  it("decodes TRAINER_STATE and reads target_w as signed i16", () => {
    expect(decodeHex(TRAINER_STATE_HEX)?.trainerState).toEqual({
      mode: 1,
      targetW: 250,
      controlState: 2,
      simGradeCentiPct: 0,
    });
    // Same frame with target_w = -100 (0xff9c -> 9c ff).
    expect(decodeHex("060400019cff02")?.trainerState).toEqual({
      mode: 1,
      targetW: -100,
      controlState: 2,
      simGradeCentiPct: 0,
    });
  });

  it("decodes trailing TRAINER_STATE sim_grade_centi_pct and defaults old frames to 0", () => {
    expect(decodeHex(TRAINER_STATE_SIM_HEX)?.trainerState).toEqual({
      mode: TRAINER_MODE_SIM,
      targetW: 0,
      controlState: 2,
      simGradeCentiPct: 390,
    });
    // Negative grade: -250 centi-percent = 0xff06 -> 06 ff.
    expect(decodeHex("0606000200000206ff")?.trainerState).toEqual({
      mode: TRAINER_MODE_SIM,
      targetW: 0,
      controlState: 2,
      simGradeCentiPct: -250,
    });
    // A 4-byte payload (no trailing field) still decodes with sim grade 0.
    expect(decodeHex(TRAINER_STATE_HEX)?.trainerState?.simGradeCentiPct).toBe(0);
    // A 5-byte payload (partial trailing field) defaults to 0 as well.
    const partial = new Uint8Array([MSG_TRAINER_STATE, 5, 0, 1, 0xfa, 0x00, 2, 0x86]);
    expect(decodeFrame(toBuffer(partial))?.trainerState).toEqual({
      mode: 1,
      targetW: 250,
      controlState: 2,
      simGradeCentiPct: 0,
    });
  });

  it("decodes DEVICE_LIST records including signed RSSI", () => {
    const msg = decodeHex(DEVICE_LIST_HEX);
    expect(msg?.devices).toEqual([
      { kind: 0, rssi: -50, connected: true, id: "T1", name: "Hammer" },
      { kind: 1, rssi: -60, connected: false, id: "HR-1", name: "Polar H10" },
    ]);
  });

  it("decodes WORKOUT_LIST including multiple steps and UTF-8 labels", () => {
    const msg = decodeHex(WORKOUT_LIST_HEX);
    expect(msg?.workouts).toEqual([GOLDEN_WORKOUT]);
    // An empty list is a single zero count byte.
    expect(decodeHex("0f010000")?.workouts).toEqual([]);
  });

  it("decodes trailing WORKOUT_LIST classification metadata and falls back for legacy frames", () => {
    // The legacy golden frame has no trailing metadata block -> safe defaults.
    const legacy = decodeHex(WORKOUT_LIST_HEX)?.workouts[0];
    expect(legacy?.category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(legacy?.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(legacy?.description).toBe("");

    // Append a classification block to the legacy frame: meta_count=1,
    // category=CLIMB, difficulty=HARD, description "Hill day" (8 bytes).
    const legacyBytes = bytesFromHex(WORKOUT_LIST_HEX);
    const desc = Array.from(new TextEncoder().encode("Hill day"));
    const taggedPayload = [
      ...Array.from(legacyBytes.slice(3)),
      1,
      WORKOUT_CATEGORY_CLIMB,
      WORKOUT_DIFFICULTY_HARD,
      desc.length,
      ...desc,
    ];
    const listFrame = (payload: number[]): Uint8Array =>
      new Uint8Array([MSG_WORKOUT_LIST, payload.length & 0xff, (payload.length >> 8) & 0xff, ...payload]);
    const tagged = decodeFrame(toBuffer(listFrame(taggedPayload)));
    expect(tagged?.workouts).toHaveLength(1);
    expect(tagged?.workouts[0].category).toBe(WORKOUT_CATEGORY_CLIMB);
    expect(tagged?.workouts[0].difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(tagged?.workouts[0].description).toBe("Hill day");
    // The legacy step data is untouched by the trailing block.
    expect(tagged?.workouts[0].steps).toEqual(GOLDEN_WORKOUT.steps);

    // Invalid/out-of-range category or difficulty normalizes to safe defaults.
    const invalidMeta = [
      ...Array.from(legacyBytes.slice(3)),
      1,
      99,
      250,
      0,
    ];
    const normalized = decodeFrame(toBuffer(listFrame(invalidMeta)));
    expect(normalized?.workouts[0].category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(normalized?.workouts[0].difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(normalized?.workouts[0].description).toBe("");
  });

  it("decodes WORKOUT_STATE", () => {
    const msg = decodeHex(WORKOUT_STATE_HEX);
    expect(msg?.workoutState).toEqual({
      status: 2,
      pauseReason: 1,
      workoutId: "w1",
      workoutName: "Sweet Spot",
      stepIndex: 1,
      stepCount: 3,
      stepLabel: "Threshold",
      stepDurationS: 300,
      stepRemainingS: 120,
      targetPowerW: 245,
      targetMode: WORKOUT_STEP_MODE_ERG,
      targetGradeCentiPct: 0,
      targetCadenceRpm: 90,
      totalElapsedS: 700,
      workoutRemainingS: 1234,
    });
  });

  it("decodes pre-v2 WORKOUT_STATE with default ERG mode and 0 grade", () => {
    const legacy = decodeHex(WORKOUT_STATE_LEGACY_HEX)?.workoutState;
    expect(legacy?.targetPowerW).toBe(245);
    expect(legacy?.targetMode).toBe(WORKOUT_STEP_MODE_ERG);
    expect(legacy?.targetGradeCentiPct).toBe(0);
  });

  it("decodes SIM grade steps and WORKOUT_STATE target mode/grade", () => {
    const mixed: Workout = {
      id: "w2",
      name: "Grades",
      steps: [
        {
          label: "Climb",
          durationS: 120,
          mode: WORKOUT_STEP_MODE_SIM,
          startPowerW: 0,
          endPowerW: 0,
          startGradeCentiPct: -250,
          endGradeCentiPct: 750,
          targetCadenceRpm: 0,
        },
        {
          label: "Spin",
          durationS: 60,
          startPowerW: 150,
          endPowerW: 150,
          targetCadenceRpm: 90,
        },
      ],
    };
    const save = encodeSaveWorkout(mixed);
    const stepBytes = save.slice(3);
    const payload = [1, ...stepBytes];
    const list = new Uint8Array(3 + payload.length);
    list[0] = MSG_WORKOUT_LIST;
    list[1] = payload.length & 0xff;
    list[2] = payload.length >> 8;
    list.set(payload, 3);
    const decoded = decodeFrame(toBuffer(list))?.workouts;
    expect(decoded).toEqual([
      {
        id: "w2",
        name: "Grades",
        category: WORKOUT_CATEGORY_GENERAL,
        difficulty: WORKOUT_DIFFICULTY_MODERATE,
        description: "",
        steps: [
          {
            label: "Climb",
            durationS: 120,
            mode: WORKOUT_STEP_MODE_SIM,
            startPowerW: 0,
            endPowerW: 0,
            startGradeCentiPct: -250,
            endGradeCentiPct: 750,
            targetCadenceRpm: 0,
          },
          {
            label: "Spin",
            durationS: 60,
            mode: WORKOUT_STEP_MODE_ERG,
            startPowerW: 150,
            endPowerW: 150,
            startGradeCentiPct: 0,
            endGradeCentiPct: 0,
            targetCadenceRpm: 90,
          },
        ],
      },
    ]);

    // WORKOUT_STATE trailing fields: SIM mode + -4.25 % grade (0xfe57 -> 57 fe).
    const statePayload = [
      1, 0, 2, 119, 50, 2, 72, 105,
      0, 1, 5, 67, 108, 105, 109, 98,
      120, 0, 60, 0, 0, 0, 0, 30, 0, 0, 0, 0, 0, 0, 0,
      WORKOUT_STEP_MODE_SIM, 0x57, 0xfe,
    ];
    const stateFrame = new Uint8Array([MSG_WORKOUT_STATE, statePayload.length, 0, ...statePayload]);
    const st = decodeFrame(toBuffer(stateFrame))?.workoutState;
    expect(st?.targetMode).toBe(WORKOUT_STEP_MODE_SIM);
    expect(st?.targetGradeCentiPct).toBe(-425);
    expect(st?.targetPowerW).toBe(0);
  });
});

describe("client-to-server encoders", () => {
  function expectFrame(actual: Uint8Array, expectedHex: string, type: number) {
    expect(actual).toBeInstanceOf(Uint8Array);
    expect(hexOf(actual)).toBe(expectedHex);
    const msg = decodeFrame(toBuffer(actual));
    expect(msg).not.toBeNull();
    expect(msg?.type).toBe(type);
  }

  it("encodeSetTargetPower: mode u8, target_w i16 LE, trailing pad", () => {
    expectFrame(encodeSetTargetPower(1, 250), SET_TARGET_POWER_HEX, MSG_SET_TARGET_POWER);
    expectFrame(encodeSetTargetPower(0, 0), "05040000000000", MSG_SET_TARGET_POWER);
    expectFrame(encodeSetTargetPower(1, 300), "050400012c0100", MSG_SET_TARGET_POWER);
  });

  it("encodeSetTrainerSimGrade: exact 2-byte signed i16 LE payload, clamped ±2000", () => {
    expectFrame(encodeSetTrainerSimGrade(390), SET_TRAINER_SIM_HEX, MSG_SET_TRAINER_SIM);
    expect(hexOf(encodeSetTrainerSimGrade(390))).toBe("1102008601");
    expect(hexOf(encodeSetTrainerSimGrade(390))).toHaveLength(10); // 5 bytes = 3 header + 2 payload
    // Zero, negative, and clamps at ±20 % ([-2000, +2000] centi-percent).
    expectFrame(encodeSetTrainerSimGrade(0), "1102000000", MSG_SET_TRAINER_SIM);
    expectFrame(encodeSetTrainerSimGrade(-250), "11020006ff", MSG_SET_TRAINER_SIM);
    expectFrame(encodeSetTrainerSimGrade(2500), "110200d007", MSG_SET_TRAINER_SIM);
    expectFrame(encodeSetTrainerSimGrade(-2500), "11020030f8", MSG_SET_TRAINER_SIM);
  });

  it("encodeScan is an empty payload frame", () => {
    expectFrame(encodeScan(), SCAN_HEX, MSG_SCAN);
  });

  it("encodeSelectDevice: kind, byte-length, UTF-8 id", () => {
    expectFrame(encodeSelectDevice(0, "T1"), SELECT_DEVICE_HEX, MSG_SELECT_DEVICE);
    expectFrame(
      encodeSelectDevice(1, "HR-1"),
      "090600010448522d31",
      MSG_SELECT_DEVICE,
    );
    // "é" is 2 UTF-8 bytes; length fields use bytes, not UTF-16 code units.
    expectFrame(encodeSelectDevice(2, "é"), "0904000202c3a9", MSG_SELECT_DEVICE);
  });

  it("encodeSaveWorkout: id, name, step count, and multiple UTF-8 steps", () => {
    expectFrame(encodeSaveWorkout(GOLDEN_WORKOUT), SAVE_WORKOUT_HEX, MSG_SAVE_WORKOUT);
    // Minimal create with non-empty id and no steps.
    expectFrame(
      encodeSaveWorkout({ id: "w1", name: "X", steps: [] }),
      "0a0600027731015800",
      MSG_SAVE_WORKOUT,
    );
  });

  it("encodeSaveWorkout appends classification metadata only when non-default", () => {
    const base = bytesFromHex(SAVE_WORKOUT_HEX);
    const tagged: Workout = {
      ...GOLDEN_WORKOUT,
      category: WORKOUT_CATEGORY_THRESHOLD,
      difficulty: WORKOUT_DIFFICULTY_HARD,
      description: "FTP",
    };
    const bytes = encodeSaveWorkout(tagged);
    // Frame header/length changes with the longer payload; the legacy payload
    // bytes before the appended metadata stay identical.
    expect(bytes[0]).toBe(MSG_SAVE_WORKOUT);
    expect(Array.from(bytes.slice(3, base.length))).toEqual(Array.from(base.slice(3)));
    expect(Array.from(bytes.slice(base.length))).toEqual([
      WORKOUT_CATEGORY_THRESHOLD,
      WORKOUT_DIFFICULTY_HARD,
      3,
      0x46, // F
      0x54, // T
      0x50, // P
    ]);
    // Category or difficulty alone (empty description) also counts as non-default.
    const onlyCategory = encodeSaveWorkout({
      ...GOLDEN_WORKOUT,
      category: WORKOUT_CATEGORY_BASE,
    });
    expect(Array.from(onlyCategory.slice(base.length))).toEqual([
      WORKOUT_CATEGORY_BASE,
      WORKOUT_DIFFICULTY_MODERATE,
      0,
    ]);
    const onlyDifficulty = encodeSaveWorkout({
      ...GOLDEN_WORKOUT,
      difficulty: WORKOUT_DIFFICULTY_EASY,
    });
    expect(Array.from(onlyDifficulty.slice(base.length))).toEqual([
      WORKOUT_CATEGORY_GENERAL,
      WORKOUT_DIFFICULTY_EASY,
      0,
    ]);
    // Missing metadata fields behave like defaults (no trailing block).
    const minimal = encodeSaveWorkout({ id: "w1", name: "X", steps: [] });
    expect(hexOf(minimal)).toBe("0a0600027731015800");
  });

  it("encodeDeleteWorkout / encodeStartWorkout carry a length-prefixed id", () => {
    expectFrame(encodeDeleteWorkout("w1"), DELETE_WORKOUT_HEX, MSG_DELETE_WORKOUT);
    expectFrame(encodeStartWorkout("w1"), START_WORKOUT_HEX, MSG_START_WORKOUT);
  });

  it("encodeStopWorkout has an empty payload", () => {
    expectFrame(encodeStopWorkout(), STOP_WORKOUT_HEX, MSG_STOP_WORKOUT);
  });

  it("encodeSetWorkoutPaused encodes the boolean as one byte", () => {
    expectFrame(encodeSetWorkoutPaused(true), PAUSE_WORKOUT_HEX, MSG_SET_WORKOUT_PAUSED);
    expectFrame(encodeSetWorkoutPaused(false), "0e010000", MSG_SET_WORKOUT_PAUSED);
  });
});

describe("decodeFrame truncation and prefix budget safety", () => {
  it("returns null for empty or header-truncated buffers", () => {
    for (const len of [0, 1, 2]) {
      expect(decodeFrame(new ArrayBuffer(len))).toBeNull();
    }
    expect(() => decodeFrame(new ArrayBuffer(0))).not.toThrow();
    expect(() => decodeFrame(new ArrayBuffer(1))).not.toThrow();
    expect(() => decodeFrame(new ArrayBuffer(2))).not.toThrow();
  });

  it("returns null when the declared payload exceeds the buffer budget", () => {
    // HEARTBEAT declares 4 payload bytes but only 2 are present.
    expect(decodeHex("0304000403")).toBeNull();
    // Declared length 0x00ff with no payload.
    expect(decodeHex("01ff00")).toBeNull();
    expect(decodeHex("01ff00010203")).toBeNull();
    // Declared length just one byte short of a valid frame.
    const full = bytesFromHex(WORKOUT_STATE_HEX);
    const short = full.slice(0, full.length - 1);
    expect(() => decodeFrame(toBuffer(short))).not.toThrow();
    expect(decodeFrame(toBuffer(short))).toBeNull();
  });

  it("every proper prefix of every golden frame returns null without throwing", () => {
    for (const golden of ALL_GOLDENS) {
      const full = bytesFromHex(golden.hex);
      for (let len = 0; len < full.length; len++) {
        const prefix = full.slice(0, len);
        let decoded: DecodedMessage | null = null;
        expect(() => {
          decoded = decodeFrame(toBuffer(prefix));
        }, `${golden.name} prefix ${len}`).not.toThrow();
        expect(decoded, `${golden.name} prefix ${len}`).toBeNull();
      }
      expect(decodeFrame(toBuffer(full))?.type).toBe(golden.type);
    }
  });

  it("ignores trailing bytes beyond the declared frame length", () => {
    for (const golden of ALL_GOLDENS) {
      const full = bytesFromHex(golden.hex);
      const padded = new Uint8Array(full.length + 3);
      padded.set(full);
      padded.set([0xaa, 0xbb, 0xcc], full.length);
      expect(() => decodeFrame(toBuffer(padded))).not.toThrow();
      expect(decodeFrame(toBuffer(padded))).toEqual(decodeFrame(toBuffer(full)));
    }
  });

  it("decodes an empty payload for every message type without throwing", () => {
    for (let type = 1; type <= 17; type++) {
      const frame = new Uint8Array([type, 0, 0]);
      const msg = decodeFrame(toBuffer(frame));
      expect(msg, `type ${type}`).not.toBeNull();
      expect(msg?.type).toBe(type);
      expect(msg?.samples).toEqual([]);
      expect(msg?.sensors).toEqual([]);
      expect(msg?.uptimeS).toBeNull();
      expect(msg?.trainerState).toBeNull();
      expect(msg?.error).toBeNull();
      expect(msg?.devices).toEqual([]);
      expect(msg?.workouts).toEqual([]);
      expect(msg?.workoutState).toBeNull();
    }
  });
});

describe("decodeFrame malformed payload resilience", () => {
  function frameBytes(type: number, payload: number[]): Uint8Array {
    return new Uint8Array([type, payload.length & 0xff, (payload.length >> 8) & 0xff, ...payload]);
  }

  it("ignores incomplete SENSOR_DATA records and trailing fragments", () => {
    const partial = decodeFrame(toBuffer(frameBytes(MSG_SENSOR_DATA, [1, 0, 0, 1, 2])));
    expect(partial?.samples).toEqual([]);

    // One complete 11-byte record followed by 5 stray bytes.
    const record = [
      1, 0, 0, 0, 0, 0x7a, 0x43, 0x15, 0xcd, 0x5b, 0x07, 9, 9, 9, 9, 9,
    ];
    const trailing = decodeFrame(toBuffer(frameBytes(MSG_SENSOR_DATA, record)));
    expect(trailing?.samples).toEqual([
      { sensorId: 1, metric: 0, value: 250, timestampMs: 123456789 },
    ]);
  });

  it("stops at a truncated SENSOR_LIST record without throwing", () => {
    const onlyTruncated = decodeFrame(toBuffer(frameBytes(MSG_SENSOR_LIST, [1, 0, 5, 0x48, 0x52])));
    expect(onlyTruncated?.sensors).toEqual([]);

    // First record valid ("HR"), second claims a 5-byte name with only 1 byte.
    const mixed = decodeFrame(
      toBuffer(
        frameBytes(MSG_SENSOR_LIST, [1, 0, 2, 0x48, 0x52, 2, 0, 5, 0x41]),
      ),
    );
    expect(mixed?.sensors).toEqual([{ id: 1, name: "HR" }]);
  });

  it("keeps HEARTBEAT/TRAINER_STATE/ERROR fields null when payloads are too short", () => {
    expect(decodeFrame(toBuffer(frameBytes(MSG_HEARTBEAT, [1, 2, 3])))?.uptimeS).toBeNull();
    expect(
      decodeFrame(toBuffer(frameBytes(MSG_TRAINER_STATE, [1, 2, 3])))?.trainerState,
    ).toBeNull();
    expect(decodeFrame(toBuffer(frameBytes(MSG_ERROR, [1, 2, 3])))?.error).toBeNull();
  });

  it("clamps ERROR message length to the bytes actually present", () => {
    // code=4, msg_len=20, but only "abc" is in the payload.
    const msg = decodeFrame(
      toBuffer(frameBytes(MSG_ERROR, [4, 0, 20, 0, 0x61, 0x62, 0x63])),
    );
    expect(msg?.error).toEqual({ code: 4, message: "abc" });
  });

  it("stops parsing DEVICE_LIST when a record is truncated at exact budget boundaries", () => {
    // Record truncated right after the 3-byte kind/rssi/connected prefix:
    // the old decoder read id_len past the declared payload end (threw when
    // the frame ended there, or read trailing bytes when extra data existed).
    expect(() =>
      decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, [1, 0, 0xce, 1]))),
    ).not.toThrow();
    expect(
      decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, [1, 0, 0xce, 1])))?.devices,
    ).toEqual([]);

    // Truncated right after the id bytes (missing name_len).
    const idOnly = [1, 0, 0xce, 1, 2, 0x54, 0x31];
    expect(() => decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, idOnly)))).not.toThrow();
    expect(decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, idOnly)))?.devices).toEqual([]);

    // Truncated mid-id: id_len claims 5 bytes but only 2 are present.
    const midId = [1, 0, 0xce, 1, 5, 0x54, 0x31];
    expect(decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, midId)))?.devices).toEqual([]);

    // Truncated name bytes: valid id then name_len claims more than remains.
    const midName = [1, 0, 0xce, 1, 2, 0x54, 0x31, 9, 0x48];
    expect(decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, midName)))?.devices).toEqual([]);

    // Trailing bytes beyond the declared length must not be consumed as a
    // id_len/name_len continuation of a truncated record.
    const truncated = frameBytes(MSG_DEVICE_LIST, [1, 0, 0xce, 1]);
    const padded = new Uint8Array([...truncated, 2, 0x54, 0x31, 2, 0x48, 0x49]);
    expect(() => decodeFrame(toBuffer(padded))).not.toThrow();
    expect(decodeFrame(toBuffer(padded))?.devices).toEqual([]);

    // A complete record followed by a truncated second record keeps the first.
    const mixed = [
      2,
      0, 0xce, 1, 2, 0x54, 0x31, 6, 0x48, 0x61, 0x6d, 0x6d, 0x65, 0x72,
      0, 0xc4, 0, 5, 0x48,
    ];
    expect(decodeFrame(toBuffer(frameBytes(MSG_DEVICE_LIST, mixed)))?.devices).toEqual([
      { kind: 0, rssi: -50, connected: true, id: "T1", name: "Hammer" },
    ]);
  });

  it("stops parsing DEVICE_LIST/WORKOUT_LIST when records run out", () => {
    // Count 2 with a single complete device record.
    const deviceRecord = [
      0, 0xce, 1, 2, 0x54, 0x31, 6, 0x48, 0x61, 0x6d, 0x6d, 0x65, 0x72,
    ];
    const devices = decodeFrame(
      toBuffer(frameBytes(MSG_DEVICE_LIST, [2, ...deviceRecord])),
    );
    expect(devices?.devices).toEqual([
      { kind: 0, rssi: -50, connected: true, id: "T1", name: "Hammer" },
    ]);

    // Count 2 but only one workout payload follows.
    const oneWorkout = bytesFromHex(`02${WORKOUT_PAYLOAD_HEX.slice(2)}`);
    const workouts = decodeFrame(toBuffer(frameBytes(MSG_WORKOUT_LIST, Array.from(oneWorkout))));
    expect(workouts?.workouts).toEqual([GOLDEN_WORKOUT]);
  });

  it("returns null workoutState when WORKOUT_STATE is truncated mid-record", () => {
    const payload = Array.from(bytesFromHex(WORKOUT_STATE_HEX)).slice(3, 3 + 10);
    const msg = decodeFrame(toBuffer(frameBytes(MSG_WORKOUT_STATE, payload)));
    expect(msg?.type).toBe(MSG_WORKOUT_STATE);
    expect(msg?.workoutState).toBeNull();
  });
});
