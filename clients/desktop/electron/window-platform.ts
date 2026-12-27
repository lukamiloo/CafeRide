// Linux/Wayland window compatibility switches. Pure (no Electron imports) so
// the feature-list merge stays unit-testable outside the Electron runtime.
//
// Chromium's WaylandFractionalScaleV1 path has mixed-DPI multi-monitor bugs:
// with a fractional-scale primary panel (e.g. 1.6667x) and an integer-scale
// external monitor, unmaximizing a frameless window on the external monitor
// can leave its content sized to the maximized window (minus CSD insets) and
// stall frame callbacks/input until it is maximized again. Disabling the
// feature keeps native Wayland and uses an integer scale factor instead.
export const LINUX_WAYLAND_DISABLED_FEATURES = ["WaylandFractionalScaleV1"] as const;

export function mergeDisabledFeatures(
  existing: string,
  additions: readonly string[],
): string {
  const seen = new Set<string>();
  const features: string[] = [];
  for (const raw of [...existing.split(","), ...additions]) {
    const feature = raw.trim();
    if (feature.length === 0 || seen.has(feature)) continue;
    seen.add(feature);
    features.push(feature);
  }
  return features.join(",");
}

// Returns the merged value for Chromium's --disable-features switch on Linux,
// or null on platforms where the Wayland workaround must not touch switches.
export function linuxDisabledFeatures(
  platform: string,
  existing: string,
): string | null {
  if (platform !== "linux") return null;
  return mergeDisabledFeatures(existing, LINUX_WAYLAND_DISABLED_FEATURES);
}
