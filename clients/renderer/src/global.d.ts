import type {
  CaferideBridge,
  CaferideHudBridge,
} from "../../desktop/electron/hud-contract";

export {};

declare global {
  interface Window {
    // Electron preload bridges (absent in a plain browser / HUD dev preview).
    caferide?: CaferideBridge;
    caferideHud?: CaferideHudBridge;
  }
}
