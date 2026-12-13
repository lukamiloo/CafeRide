// CafeRide binary wire protocol (v1) — TypeScript mirror of server/include/protocol.hpp.
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).

// ---- Error codes (ERROR message) ------------------------------------------
export const ERR_SENSOR_DISCONNECTED = 1;
export const ERR_UNKNOWN_METRIC = 2;
export const ERR_BLE_UNAVAILABLE = 3;
export const ERR_BLE_CONNECT = 4;
export const ERR_TRAINER_CONTROL = 5;

export const MSG_SENSOR_DATA = 0x01;
export const MSG_SENSOR_LIST = 0x02;
export const MSG_HEARTBEAT = 0x03;
export const MSG_ERROR = 0x04;
export const MSG_SET_TARGET_POWER = 0x05; // client -> server
export const MSG_TRAINER_STATE = 0x06; // server -> client
export const MSG_DEVICE_LIST = 0x07; // server -> client
export const MSG_SCAN = 0x08; // client -> server
export const MSG_SELECT_DEVICE = 0x09; // client -> server

export const DEVICE_KIND_TRAINER = 0;
export const DEVICE_KIND_HR = 1;
export const DEVICE_KIND_CADENCE = 2;

export const TRAINER_MODE_OFF = 0;
export const TRAINER_MODE_ERG = 1;

export const TRAINER_CONTROL_UNAVAILABLE = 0;
export const TRAINER_CONTROL_AVAILABLE = 1;
export const TRAINER_CONTROL_ACQUIRED = 2;

export const METRIC_POWER = 0;
export const METRIC_HEART_RATE = 1;
export const METRIC_CADENCE = 2;
export const METRIC_SPEED = 3;
export const METRIC_DISTANCE = 4;
export const METRIC_ENERGY = 5;

export const METRIC_NAMES: Record<number, string> = {
  [METRIC_POWER]: "Power",
  [METRIC_HEART_RATE]: "Heart Rate",
  [METRIC_CADENCE]: "Cadence",
  [METRIC_SPEED]: "Speed",
  [METRIC_DISTANCE]: "Distance",
  [METRIC_ENERGY]: "Energy",
};

// Display units. Wire values are SI (m/s, m, kJ); the renderer converts.
export const METRIC_UNITS: Record<number, string> = {
  [METRIC_POWER]: "W",
  [METRIC_HEART_RATE]: "bpm",
  [METRIC_CADENCE]: "rpm",
  [METRIC_SPEED]: "km/h",
  [METRIC_DISTANCE]: "km",
  [METRIC_ENERGY]: "kJ",
};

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
  mode: number; // 0 = off, 1 = ERG
  targetW: number;
  controlState: number; // 0 unavailable, 1 acquiring, 2 acquired
}

export interface DeviceInfo {
  kind: number; // 0 = trainer, 1 = heart rate
  rssi: number; // dBm; 0 when unknown
  connected: boolean;
  id: string;
  name: string;
}

export interface DecodedMessage {
  type: number;
  samples: SensorSample[];
  sensors: SensorInfo[];
  uptimeS: number | null;
  trainerState: TrainerState | null;
  error: ServerError | null;
  devices: DeviceInfo[];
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
  };
  const end = 3 + len;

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
      // payload: mode:u8, target_w:i16, control:u8
      if (len >= 4) {
        msg.trainerState = {
          mode: view.getUint8(3),
          targetW: view.getInt16(4, true),
          controlState: view.getUint8(6),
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
        const idLen = view.getUint8(offset);
        offset += 1;
        if (offset + idLen > end) break;
        const id = textDecoder.decode(new Uint8Array(bytes, offset, idLen));
        offset += idLen;
        const nameLen = view.getUint8(offset);
        offset += 1;
        if (offset + nameLen > end) break;
        const name = textDecoder.decode(new Uint8Array(bytes, offset, nameLen));
        offset += nameLen;
        msg.devices.push({ kind, rssi, connected, id, name });
      }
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
