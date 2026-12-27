// Shared contract for the dashboard window's custom Linux/Windows titlebar.
// Pure TypeScript with zero runtime imports so Electron main, the sandboxed
// preload (type-only imports) and the Vite renderer all stay in sync.

export const WINDOW_CHANNELS = {
  minimize: "window:minimize",
  toggleMaximize: "window:toggle-maximize",
  close: "window:close",
  getState: "window:get-state",
  stateChanged: "window:state-changed",
} as const;

export type WindowChannel = (typeof WINDOW_CHANNELS)[keyof typeof WINDOW_CHANNELS];

export interface WindowControlState {
  maximized: boolean;
  fullscreen: boolean;
}

export interface CaferideWindowControlsBridge {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  getState(): Promise<WindowControlState>;
  onStateChange(callback: (state: WindowControlState) => void): () => void;
}

export function asWindowControlState(value: unknown): WindowControlState | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<WindowControlState>;
  if (typeof raw.maximized !== "boolean" || typeof raw.fullscreen !== "boolean") {
    return null;
  }
  return { maximized: raw.maximized, fullscreen: raw.fullscreen };
}
