// TelemetryClient: a reusable WebSocket client for the CafeRide protocol.
//
// Encapsulates connect/reconnect, frame decoding, and the "source connected vs
// WebSocket connected" distinction, dispatching typed events to a handlers
// object. Shared by the web dashboard and the desktop HUD so the wire logic
// exists in exactly one place.
import {
  decodeFrame,
  encodeScan,
  encodeSelectDevice,
  encodeSetTargetPower,
  encodeSetTrainerSimGrade,
  encodeSaveWorkout,
  encodeDeleteWorkout,
  encodeStartWorkout,
  encodeStopWorkout,
  encodeSetWorkoutPaused,
  ERR_SENSOR_DISCONNECTED,
  MSG_SENSOR_DATA,
  MSG_SENSOR_LIST,
  MSG_HEARTBEAT,
  MSG_TRAINER_STATE,
  MSG_DEVICE_LIST,
  MSG_WORKOUT_LIST,
  MSG_WORKOUT_STATE,
  MSG_ERROR,
  type DecodedMessage,
  type SensorSample,
  type SensorInfo,
  type TrainerState,
  type DeviceInfo,
  type ServerError,
  type Workout,
  type WorkoutState,
} from "./protocol";

export interface TelemetryHandlers {
  // wsConnected: the WebSocket is open. sourceConnected: live sensor data is
  // arriving (the backend has a connected trainer). Emitted on every change.
  onStatus?(wsConnected: boolean, sourceConnected: boolean): void;
  onSamples?(samples: SensorSample[]): void;
  onSensorList?(sensors: SensorInfo[]): void;
  onTrainerState?(state: TrainerState): void;
  onDeviceList?(devices: DeviceInfo[]): void;
  onError?(error: ServerError): void;
  onHeartbeat?(uptimeS: number): void;
  onWorkoutList?(workouts: Workout[]): void;
  onWorkoutState?(state: WorkoutState): void;
}

export class TelemetryClient {
  private socket: WebSocket | null = null;
  private wsConnected = false;
  private sourceConnected = false;
  private reconnectTimer: number | undefined;
  private stopped = false;

  constructor(
    private readonly url: string,
    private readonly handlers: TelemetryHandlers,
    private readonly reconnectMs = 1500,
  ) {}

  get isOpen(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.cancelReconnect();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.wsConnected = false;
    this.sourceConnected = false;
  }

  sendSetTargetPower(mode: number, watts: number): void {
    if (this.isOpen) this.socket!.send(encodeSetTargetPower(mode, watts));
  }

  sendSetTrainerSimGrade(gradeCentiPct: number): void {
    if (this.isOpen) this.socket!.send(encodeSetTrainerSimGrade(gradeCentiPct));
  }

  sendScan(): void {
    if (this.isOpen) this.socket!.send(encodeScan());
  }

  sendSelectDevice(kind: number, id: string): void {
    if (this.isOpen) this.socket!.send(encodeSelectDevice(kind, id));
  }

  saveWorkout(workout: Workout): void {
    if (this.isOpen) this.socket!.send(encodeSaveWorkout(workout));
  }

  deleteWorkout(id: string): void {
    if (this.isOpen) this.socket!.send(encodeDeleteWorkout(id));
  }

  startWorkout(id: string): void {
    if (this.isOpen) this.socket!.send(encodeStartWorkout(id));
  }

  stopWorkout(): void {
    if (this.isOpen) this.socket!.send(encodeStopWorkout());
  }

  setWorkoutPaused(paused: boolean): void {
    if (this.isOpen) this.socket!.send(encodeSetWorkoutPaused(paused));
  }

  private setSourceConnected(value: boolean): void {
    if (this.sourceConnected === value) return;
    this.sourceConnected = value;
    this.handlers.onStatus?.(this.wsConnected, this.sourceConnected);
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.socket = ws;
    ws.binaryType = "arraybuffer";

    ws.onopen = () => {
      this.wsConnected = true;
      this.handlers.onStatus?.(this.wsConnected, this.sourceConnected);
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const msg = decodeFrame(ev.data);
      if (!msg) return;
      this.dispatch(msg);
    };

    ws.onclose = () => {
      this.socket = null;
      this.wsConnected = false;
      this.sourceConnected = false;
      this.handlers.onStatus?.(false, false);
      this.scheduleReconnect();
    };

    ws.onerror = () => ws.close();
  }

  private dispatch(msg: DecodedMessage): void {
    switch (msg.type) {
      case MSG_SENSOR_DATA:
        if (msg.samples.length > 0) {
          this.setSourceConnected(true);
          this.handlers.onSamples?.(msg.samples);
        }
        break;
      case MSG_SENSOR_LIST:
        this.handlers.onSensorList?.(msg.sensors);
        break;
      case MSG_HEARTBEAT:
        if (msg.uptimeS !== null) this.handlers.onHeartbeat?.(msg.uptimeS);
        break;
      case MSG_TRAINER_STATE:
        if (msg.trainerState) this.handlers.onTrainerState?.(msg.trainerState);
        break;
      case MSG_DEVICE_LIST:
        this.handlers.onDeviceList?.(msg.devices);
        break;
      case MSG_WORKOUT_LIST:
        this.handlers.onWorkoutList?.(msg.workouts);
        break;
      case MSG_WORKOUT_STATE:
        if (msg.workoutState) this.handlers.onWorkoutState?.(msg.workoutState);
        break;
      case MSG_ERROR:
        if (msg.error) {
          if (msg.error.code === ERR_SENSOR_DISCONNECTED) {
            // A sleeping trainer is expected; reflect it in the source state
            // rather than surfacing it as an error to the console.
            this.setSourceConnected(false);
          } else {
            this.handlers.onError?.(msg.error);
          }
        }
        break;
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    this.cancelReconnect();
    this.reconnectTimer = window.setTimeout(() => this.connect(), this.reconnectMs);
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer !== undefined) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }
}
