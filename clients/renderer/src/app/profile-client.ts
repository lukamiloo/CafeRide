// Renderer <-> main rider-profile bridge glue. Preferences remain the local
// synchronous source of truth for existing consumers (Settings, Home, HUD,
// History, Pixel Trail); this client mirrors profile fields + appearance into
// main's owner-scoped SQLite row (which queues/uploads/syncs to public.profiles)
// and hydrates preferences whenever main broadcasts a cached/claimed/cloud
// profile (sign-in, sign-out, account switch or cross-device merge).
import {
  loadPreferences,
  normalizePreferences,
  onPreferencesChange,
  savePreferences,
  type UserPreferences,
} from "./preferences";
import { localProfileBridge } from "./profile-bridge";
import type {
  CaferideProfileBridge,
  LocalProfile,
  ProfileSaveInput,
  ProfileSnapshot,
} from "../../../desktop/electron/profile-contract";

function profileInputFromPreferences(prefs: UserPreferences): ProfileSaveInput {
  return {
    displayName: prefs.riderName,
    units: prefs.units,
    weightKg: prefs.weightKg,
    ftpW: prefs.ftpW,
    visibility: prefs.visibility,
    leaderboardOptOut: prefs.leaderboardOptOut,
    appearance: prefs.appearance,
  };
}

function sanitizeDisplayNameForPreferences(value: string): string {
  return value.replace(/[\r\n]/g, " ").slice(0, 32);
}

function preferencesMatchProfile(prefs: UserPreferences, profile: LocalProfile): boolean {
  return (
    prefs.riderName === sanitizeDisplayNameForPreferences(profile.displayName) &&
    prefs.units === profile.units &&
    prefs.weightKg === profile.weightKg &&
    prefs.ftpW === profile.ftpW &&
    prefs.visibility === profile.visibility &&
    prefs.leaderboardOptOut === profile.leaderboardOptOut &&
    JSON.stringify(prefs.appearance) === JSON.stringify(profile.appearance)
  );
}

// Applies a main-process profile row to the local preferences store without
// echoing it back to main. HUD preferences ride along unchanged, and the
// normal preferences event updates every existing consumer live.
export function applyProfileToPreferences(profile: LocalProfile): boolean {
  const prefs = loadPreferences();
  if (preferencesMatchProfile(prefs, profile)) return false;
  const next = normalizePreferences({
    ...prefs,
    riderName: sanitizeDisplayNameForPreferences(profile.displayName),
    units: profile.units,
    weightKg: profile.weightKg,
    ftpW: profile.ftpW,
    visibility: profile.visibility,
    leaderboardOptOut: profile.leaderboardOptOut,
    appearance: profile.appearance,
  });
  savePreferences(next);
  return true;
}

export interface ProfileClientHandle {
  dispose(): void;
}

// Wires localStorage preferences to the main profile bridge for the app
// lifetime. No bridge (plain browser/preload dev) is a no-op. Returns a
// disposer for tests.
export function startProfileSync(
  bridge: CaferideProfileBridge | null = localProfileBridge(),
): ProfileClientHandle {
  if (!bridge) {
    return { dispose: () => {} };
  }
  let disposed = false;
  let applying = false;

  const pushPreferences = (prefs: UserPreferences): void => {
    if (disposed || applying) return;
    try {
      void Promise.resolve(bridge.save(profileInputFromPreferences(prefs))).catch(() => {
        // Local preferences remain authoritative while offline/storage fails;
        // the next change or sign-in/sync pass retries.
      });
    } catch {
      // A missing/throwing bridge must never break preference edits.
    }
  };

  const handleSnapshot = (snapshot: ProfileSnapshot | null): void => {
    if (disposed || !snapshot || typeof snapshot !== "object") return;
    if (snapshot.profile) {
      applying = true;
      try {
        applyProfileToPreferences(snapshot.profile);
      } finally {
        applying = false;
      }
      return;
    }
    if (!snapshot.signedIn) {
      // First launch (or a fresh guest scope): seed the guest row from the
      // preferences already on this device so guest edits survive sign-in.
      pushPreferences(loadPreferences());
    }
  };

  let unsubscribePrefs: (() => void) | null = null;
  let unsubscribeProfile: (() => void) | null = null;
  try {
    unsubscribePrefs = onPreferencesChange((prefs) => pushPreferences(prefs));
  } catch {
    unsubscribePrefs = null;
  }
  try {
    const off = bridge.onChange((snapshot) => {
      if (!disposed) handleSnapshot(snapshot);
    });
    if (typeof off === "function") unsubscribeProfile = off;
  } catch {
    // Fall through to the one-shot state read below.
  }
  try {
    void Promise.resolve(bridge.getState())
      .then((result) => {
        if (disposed || !result || !result.ok) return;
        handleSnapshot({ profile: result.profile, signedIn: result.signedIn });
      })
      .catch(() => {
        // Non-fatal: local preferences keep working and sync retries on next change.
      });
  } catch {
    // Ignore a throwing bridge.
  }

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        unsubscribePrefs?.();
      } catch {
        // ignore
      }
      try {
        unsubscribeProfile?.();
      } catch {
        // ignore
      }
    },
  };
}
