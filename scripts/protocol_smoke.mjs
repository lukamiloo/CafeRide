// CafeRide end-to-end protocol smoke test.
//
// Exercises every wire feature in one pass: SENSOR_LIST, SENSOR_DATA,
// HEARTBEAT, TRAINER_STATE + ERG control, DEVICE_LIST / SCAN / SELECT_DEVICE,
// and ERROR frames. Works against both `--backend mock` (predictable) and the
// real BLE source (device ids discovered at runtime).
//
// Usage:
//   node scripts/protocol_smoke.mjs [ws://host:port]
//
// Exit code 0 = all applicable checks passed, 1 = at least one failed.

const url = process.argv[2] || "ws://127.0.0.1:9002";

const dec = new TextDecoder();
const enc = new TextEncoder();

// ---- protocol constants (mirror of server/include/protocol.hpp) ----------
const MSG_SENSOR_DATA = 0x01;
const MSG_SENSOR_LIST = 0x02;
const MSG_HEARTBEAT = 0x03;
const MSG_ERROR = 0x04;
const MSG_SET_TARGET_POWER = 0x05;
const MSG_TRAINER_STATE = 0x06;
const MSG_DEVICE_LIST = 0x07;
const MSG_SCAN = 0x08;
const MSG_SELECT_DEVICE = 0x09;

const MODE_OFF = 0;
const MODE_ERG = 1;
const CONTROL_ACQUIRED = 2;
const KIND_TRAINER = 0;
const KIND_HR = 1;
const KIND_CADENCE = 2;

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
let selected = null; // { kind, id } last select request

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
  timers.push(setTimeout(() => {
    const list = deviceLists[deviceLists.length - 1];
    if (!list) return;
    const target = list.find((d) => d.kind === KIND_CADENCE && !d.connected);
    if (!target) {
      console.log("→ SELECT_DEVICE cadence skipped (no alternate cadence device)");
      return;
    }
    selected = { kind: target.kind, id: target.id };
    const id = enc.encode(target.id);
    const payload = new Uint8Array(2 + id.length);
    payload[0] = target.kind;
    payload[1] = id.length;
    payload.set(id, 2);
    console.log(`→ SELECT_DEVICE cadence ${target.id}`);
    ws.send(frame(MSG_SELECT_DEVICE, payload));
  }, 3000));

  // t=4.0s — select an unknown device (expect ERROR).
  timers.push(setTimeout(() => {
    const id = enc.encode("does-not-exist");
    const payload = new Uint8Array(2 + id.length);
    payload[0] = KIND_TRAINER;
    payload[1] = id.length;
    payload.set(id, 2);
    console.log("→ SELECT_DEVICE unknown (expect ERROR)");
    ws.send(frame(MSG_SELECT_DEVICE, payload));
  }, 4000));

  // t=5.0s — ERG off.
  timers.push(setTimeout(() => {
    const payload = new Uint8Array([MODE_OFF, ...i16(0)]);
    console.log("→ SET_TARGET_POWER off");
    ws.send(frame(MSG_SET_TARGET_POWER, payload));
  }, 5000));

  // t=7.0s — finish and evaluate.
  timers.push(setTimeout(() => evaluate(), 7000));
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
      trainerStates.push({ mode, target, control });
      break;
    }
    case MSG_DEVICE_LIST:
      deviceLists.push(parseDeviceList(buf));
      break;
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

  // 4. Device list + scan + switch.
  check("DEVICE_LIST received", deviceLists.length > 0);
  if (deviceLists.length > 0) {
    const first = deviceLists[0];
    check("device list has at least one device", first.length > 0, `${first.length} device(s)`);
    check(
      "device list reports a connected device",
      first.some((d) => d.connected)
    );
  }
  if (selected) {
    // Find the latest list that reflects the switch (last list received).
    const latest = deviceLists[deviceLists.length - 1];
    const target = latest.find((d) => d.id === selected.id);
    check("switched device is now connected", !!target && target.connected);
    if (selected.kind === KIND_CADENCE) {
      check("cadence sensor selectable", !!target && target.connected);
    }
  } else {
    check("device switching exercised", false, "no alternate device available");
  }

  // 5. Error handling.
  check("ERROR frame received for unknown device", errors.length > 0, errors.map((e) => e.message).join("; "));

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
