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

export interface DecodedMessage {
  type: number;
  samples: SensorSample[];
}

// Decode one complete application frame (the bytes AFTER the WebSocket
// framing has been stripped by the browser).
export function decodeFrame(bytes: ArrayBuffer): DecodedMessage | null {
  const view = new DataView(bytes);
  if (view.byteLength < 3) return null;

  const type = view.getUint8(0);
  const len = view.getUint16(1, true); // little-endian

  if (view.byteLength < 3 + len) return null;

  const samples: SensorSample[] = [];

  if (type === MSG_SENSOR_DATA) {
    // repeated [sensor_id:u16][metric:u8][value:f32][timestamp:u32]
    let offset = 3;
    // A record occupies 11 bytes; require the whole record to be present.
    while (offset + 11 <= 3 + len) {
      samples.push({
        sensorId: view.getUint16(offset, true),
        metric: view.getUint8(offset + 2),
        value: view.getFloat32(offset + 3, true),
        timestampMs: view.getUint32(offset + 7, true),
      });
      offset += 11;
    }
  }

  return { type, samples };
}