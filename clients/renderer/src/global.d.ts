export {};

declare global {
  interface Window {
    // Electron preload bridges (absent in a plain browser / HUD dev preview).
    caferide?: {
      showHud(): void;
      hideHud(): void;
      toggleFullscreen(): void;
      exitFullscreen(): void;
    };
    caferideHud?: { setHeight(height: number): void };
  }
}
