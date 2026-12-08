// CafeRide binary wire protocol (v1) — TypeScript mirror of backend/include/protocol.hpp.
//
// Every WebSocket message is one frame:
//   [type:u8][len:u16][payload: len bytes]
//
// All integers are little-endian (matches BLE FTMS byte order).

export const MSG_SENSOR_DATA = 0x01;
export const MSG_SENSOR_LIST = 0x02;
export const MSG_HEARTBEAT = 0x03;
export const MSG_ERROR = 0x04;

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

export interface DecodedMessage {
  type: number;
  samples: SensorSample[];
  sensors: SensorInfo[];
  uptimeS: number | null;
  error: ServerError | null;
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
    error: null,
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
  }

  return msg;
}
