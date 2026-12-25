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
export type SelectListener<K extends keyof AppState> = (
  value: AppState[K],
  prev: AppState[K],
  state: AppState,
) => void;
export type SampleListener = (samples: SensorSample[]) => void;
export type ErrorListener = (error: ServerError) => void;

interface Watcher {
  keys: readonly (keyof AppState)[];
  notify(state: AppState, prev: AppState): void;
}

// Shared state + tiny event hub. Screens subscribe and patch only the DOM that
// changed; there is no virtual DOM or full re-render. `select`/`watch` only
// wake listeners when one of their selected keys changes by Object.is (e.g. a
// heartbeat `uptimeS` tick won't wake screens that don't display uptime).
export class AppStore {
  private current: AppState = initialAppState();
  private readonly stateListeners = new Set<StateListener>();
  private readonly watchers = new Set<Watcher>();
  private readonly sampleListeners = new Set<SampleListener>();
  private readonly errorListeners = new Set<ErrorListener>();

  get state(): AppState {
    return this.current;
  }

  // Broad subscription: wakes on every patch (kept for compatibility).
  subscribe(listener: StateListener): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  // Single-key subscription: listener receives the selected value and its
  // previous value. Does not fire immediately; read `store.state` for the
  // current value when wiring up.
  select<K extends keyof AppState>(key: K, listener: SelectListener<K>): () => void {
    const watcher: Watcher = {
      keys: [key],
      notify: (state, prev) => listener(state[key], prev[key], state),
    };
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
  }

  // Multi-key subscription: fires when any listed key changes by Object.is.
  watch<K extends keyof AppState>(keys: readonly K[], listener: StateListener): () => void {
    const uniqueKeys = [...new Set(keys)];
    const watcher: Watcher = {
      keys: uniqueKeys,
      notify: (state, prev) => listener(state, prev),
    };
    this.watchers.add(watcher);
    return () => this.watchers.delete(watcher);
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
    const state = this.current;
    for (const listener of this.stateListeners) listener(state, prev);
    for (const watcher of this.watchers) {
      let changed = false;
      for (const key of watcher.keys) {
        if (!Object.is(state[key], prev[key])) {
          changed = true;
          break;
        }
      }
      if (changed) watcher.notify(state, prev);
    }
  }

  emitSamples(samples: SensorSample[]): void {
    for (const listener of this.sampleListeners) listener(samples);
  }

  emitError(error: ServerError): void {
    for (const listener of this.errorListeners) listener(error);
  }

  // Drop every listener (tests / HMR / app teardown).
  dispose(): void {
    this.stateListeners.clear();
    this.watchers.clear();
    this.sampleListeners.clear();
    this.errorListeners.clear();
  }
}
