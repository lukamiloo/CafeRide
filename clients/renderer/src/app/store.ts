import type {
  DeviceInfo,
  SensorSample,
  ServerError,
  TrainerState,
  Workout,
  WorkoutState,
} from "@caferide/core";

// App-level state shared by the dashboard screens (and, in its own renderer
// process, the HUD). High-frequency sensor samples are delivered separately via
// onSamples so they don't wake every state subscriber at 10 Hz.
export interface AppState {
  connected: boolean;
  sourceConnected: boolean;
  sensorCount: number;
  uptimeS: number;
  devices: DeviceInfo[];
  trainerState: TrainerState | null;
  workoutLibrary: Workout[];
  workoutState: WorkoutState | null;
}

export function initialAppState(): AppState {
  return {
    connected: false,
    sourceConnected: false,
    sensorCount: 0,
    uptimeS: 0,
    devices: [],
    trainerState: null,
    workoutLibrary: [],
    workoutState: null,
  };
}

export type StateListener = (state: AppState, prev: AppState) => void;
export type SampleListener = (samples: SensorSample[]) => void;
export type ErrorListener = (error: ServerError) => void;

// Shared state + tiny event hub. Screens subscribe and patch only the DOM that
// changed; there is no virtual DOM or full re-render.
export class AppStore {
  private current: AppState = initialAppState();
  private readonly stateListeners = new Set<StateListener>();
  private readonly sampleListeners = new Set<SampleListener>();
  private readonly errorListeners = new Set<ErrorListener>();

  get state(): AppState {
    return this.current;
  }

  subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onSamples(listener: SampleListener): () => void {
    this.sampleListeners.add(listener);
    return () => this.sampleListeners.delete(listener);
  }

  onError(listener: ErrorListener): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  update(patch: Partial<AppState>): void {
    const prev = this.current;
    this.current = { ...prev, ...patch };
    for (const listener of this.stateListeners) listener(this.current, prev);
  }

  emitSamples(samples: SensorSample[]): void {
    for (const listener of this.sampleListeners) listener(samples);
  }

  emitError(error: ServerError): void {
    for (const listener of this.errorListeners) listener(error);
  }
}
