export {};

declare global {
  interface Window {
    // Electron preload bridges (absent in a plain browser / HUD dev preview).
    caferide?: {
      showHud(preferencesJson?: string): void;
      hideHud(): void;
      syncHudPreferences(preferencesJson: string): void;
      toggleFullscreen(): void;
      exitFullscreen(): void;
    };
    caferideHud?: {
      setHeight(height: number): void;
      onPreferences(callback: (preferencesJson: string) => void): void;
    };
  }
}
