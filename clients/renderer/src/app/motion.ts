// Shared reduced-motion resolver for JS/canvas consumers (Home Trail Reel,
// Pixel Trail, game-mode workout stage and pop-out HUD Cade cam). CSS consumers
// use the root `html[data-motion="reduce"]` attribute plus the system
// `prefers-reduced-motion` media query; JS consumers use this helper so a
// manual Reduce motion preference OR the OS setting freezes decorative motion.
import type { MotionPreference } from "./graphics";
import { PREFERENCES_EVENT, loadPreferences } from "./preferences";

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Effective reduced-motion state: system flag OR explicit user override. */
export function resolveReducedMotion(
  systemReduced: boolean,
  motion: MotionPreference,
): boolean {
  return systemReduced || motion === "reduce";
}

/** Reads the current OS/browser reduced-motion media query safely. */
export function systemPrefersReducedMotion(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

/**
 * Current effective reduced-motion state. Pass an explicit preference from an
 * IPC payload (pop-out HUD) to avoid reading localStorage for that window;
 * dashboard consumers can omit it and read the stored preference.
 */
export function currentReducedMotion(motion?: MotionPreference): boolean {
  let preference = motion;
  if (preference === undefined) {
    try {
      preference = loadPreferences().motion;
    } catch {
      preference = "system";
    }
  }
  return resolveReducedMotion(systemPrefersReducedMotion(), preference);
}

export interface ReducedMotionWatchOptions {
  /** Supplies the active motion preference; defaults to stored preferences. */
  getMotion?: () => MotionPreference;
  /** Listen for dashboard localStorage preference events (default true). */
  listenToPreferences?: boolean;
}

export interface ReducedMotionWatcher {
  /** Latest effective reduced-motion value. */
  readonly reduced: boolean;
  /** Recompute from the current preference/system flag and notify on change. */
  refresh(): void;
  dispose(): void;
}

/**
 * Subscribes to both the system reduced-motion media query and the manual
 * motion preference, notifying only when the effective value changes. The HUD
 * passes `getMotion` tied to its IPC preferences and `listenToPreferences:
 * false`, calling `refresh()` after applying each `hud:preferences` payload.
 */
export function watchReducedMotion(
  onChange: (reduced: boolean) => void,
  options: ReducedMotionWatchOptions = {},
): ReducedMotionWatcher {
  const getMotion =
    options.getMotion ??
    ((): MotionPreference => {
      try {
        return loadPreferences().motion;
      } catch {
        return "system";
      }
    });
  const listenToPreferences = options.listenToPreferences ?? true;
  const compute = (): boolean =>
    resolveReducedMotion(systemPrefersReducedMotion(), getMotion());
  let reduced = compute();
  let disposed = false;

  const update = (): void => {
    if (disposed) return;
    const next = compute();
    if (next === reduced) return;
    reduced = next;
    onChange(next);
  };

  let query: MediaQueryList | null = null;
  try {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      query = window.matchMedia(REDUCED_MOTION_QUERY);
      if (typeof query.addEventListener === "function") {
        query.addEventListener("change", update);
      } else if (typeof query.addListener === "function") {
        query.addListener(update);
      }
    }
  } catch {
    query = null;
  }

  const onPreferences = (): void => update();
  if (
    listenToPreferences &&
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
  ) {
    window.addEventListener(PREFERENCES_EVENT, onPreferences);
  }

  return {
    get reduced(): boolean {
      return reduced;
    },
    refresh: update,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      try {
        if (query) {
          if (typeof query.removeEventListener === "function") {
            query.removeEventListener("change", update);
          } else if (typeof query.removeListener === "function") {
            query.removeListener(update);
          }
        }
      } catch {
        // ignore teardown failures
      }
      if (
        listenToPreferences &&
        typeof window !== "undefined" &&
        typeof window.removeEventListener === "function"
      ) {
        window.removeEventListener(PREFERENCES_EVENT, onPreferences);
      }
    },
  };
}
