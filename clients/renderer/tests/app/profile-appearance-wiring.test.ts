// Static contract tests for Step 7 rider profile/appearance wiring: main-only
// Supabase/validation, sandbox-safe preload channels, preferences HUD/game
// appearance propagation, registry-driven Appearance tab and CSS/motion rules.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");
const repoFile = (relative: string): string =>
  readFileSync(path.resolve(here, "../../../..", relative), "utf8");

const preloadTs = repoFile("clients/desktop/electron/preload.ts");
const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
const mainTs = repoFile("clients/desktop/electron/main.ts");
const syncRuntimeTs = repoFile("clients/desktop/electron/sync-runtime.ts");
const syncServiceTs = repoFile("clients/desktop/electron/sync-service.ts");
const syncClientTs = repoFile("clients/desktop/electron/sync-client.ts");
const syncMappingTs = repoFile("clients/desktop/electron/sync-mapping.ts");
const profileContractTs = repoFile("clients/desktop/electron/profile-contract.ts");
const profileServiceTs = repoFile("clients/desktop/electron/profile-service.ts");
const profileRuntimeTs = repoFile("clients/desktop/electron/profile-runtime.ts");
const appearanceContractTs = repoFile("clients/desktop/electron/appearance-contract.ts");
const localStoreTs = repoFile("clients/desktop/electron/local-store.ts");

describe("profile/appearance IPC boundary and main-process ownership", () => {
  it("exposes a typed sandbox-safe profile bridge with literal channels and no secrets", () => {
    expect(preloadTs).toContain('const CH_PROFILE_GET_STATE: ProfileChannel = "profile:get-state";');
    expect(preloadTs).toContain('const CH_PROFILE_SAVE: ProfileChannel = "profile:save";');
    expect(preloadTs).toContain('const CH_PROFILE_CHANGED: ProfileChannel = "profile:changed";');
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_PROFILE_GET_STATE)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_PROFILE_SAVE, input)");
    expect(preloadTs).toContain("ipcRenderer.removeListener(CH_PROFILE_CHANGED, listener)");
    expect(preloadTs).toContain("profile,\n  social,\n  strava,\n};");
    expect(preloadTs).not.toMatch(/service_role|SERVICE_ROLE|safeStorage|refresh_token/);
    expect(hudContractTs).toContain("profile: CaferideProfileBridge;");
    expect(profileContractTs).toContain("export const PROFILE_CHANNELS");
    expect(profileContractTs).toContain("export interface CaferideProfileBridge");
    expect(profileContractTs).toContain("normalizeProfilePatch");
    expect(profileContractTs).toContain("guestProfileHasLocalEdits");
    expect(profileRuntimeTs).toContain("ipcMain.handle(PROFILE_CHANNELS.save");
    expect(profileRuntimeTs).toContain("hooks.onChanged?.()");
    expect(profileServiceTs).toContain("openLocalActivityStore");
    expect(profileServiceTs).toContain("store.saveProfile(");
    expect(profileServiceTs).toContain("store.getProfile(");
    expect(profileServiceTs).not.toMatch(/@supabase|access_token|refresh_token/);
    expect(appearanceContractTs).toContain("APPEARANCE_VERSION = 1");
    expect(appearanceContractTs).toContain("validateAppearanceInput");
    expect(appearanceContractTs).toContain("normalizeAppearance");
    expect(localStoreTs).toContain("rider_profile_sync");
    expect(localStoreTs).toContain("CREATE TABLE rider_profiles");
    expect(localStoreTs).toContain("claimGuestProfileForUser");
    expect(localStoreTs).toContain("mergeCloudProfile");
  });

  it("wires profile service, sync hooks and viewer scoping in main only", () => {
    expect(mainTs).toContain("const profileService = new ProfileService();");
    expect(mainTs).toContain("registerProfileIpc(profileService, {");
    expect(mainTs).toContain("broadcastProfileSnapshot()");
    expect(mainTs).toContain("syncRuntime?.notifyProfileChanged()");
    expect(mainTs).toContain("profileService.setViewer(userId)");
    expect(mainTs).toContain("onProfileChanged: () =>");
    expect(mainTs).toContain("syncAuthProfileProjection();");
    expect(mainTs).toContain("broadcastProfileSnapshot();");
    expect(mainTs).toContain("unregisterProfileIpc();");
    expect(syncRuntimeTs).toContain("onProfileChanged: () => options.onProfileChanged?.()");
    expect(syncRuntimeTs).toContain("notifyProfileChanged: () =>");
    expect(syncServiceTs).toContain("updateProfile(userId: string, row: CloudProfileUpdateRow)");
    expect(syncServiceTs).toContain("getProfile(userId: string)");
    expect(syncClientTs).toContain('.from("profiles")');
    expect(syncClientTs).toContain('.eq("id", userId)');
    expect(syncMappingTs).toContain("mapLocalProfileToCloud");
    expect(syncMappingTs).toContain("mapCloudProfileRow");
    expect(syncMappingTs).toContain("decideProfileMerge");
    expect(syncMappingTs).not.toMatch(/from ["']electron["']/);
    expect(syncServiceTs).not.toMatch(/from ["']electron["']/);
    expect(syncServiceTs).not.toMatch(/access_token|refresh_token|anonKey/);
    expect(syncClientTs).not.toMatch(/access_token|refresh_token|anonKey/);
  });
});

describe("renderer profile client + appearance propagation", () => {
  it("keeps renderer free of Supabase/tokens and starts profile sync at boot", () => {
    const mainRenderer = rendererSrc("main.ts");
    const profileClient = rendererSrc("app/profile-client.ts");
    const profileBridge = rendererSrc("app/profile-bridge.ts");
    expect(mainRenderer).toContain("startProfileSync();");
    expect(profileBridge).toContain("window.caferide?.profile ?? null");
    expect(profileClient).not.toMatch(/@supabase|safeStorage|ipcRenderer|refresh_token|access_token|service_role/i);
    expect(profileClient).toContain("applyProfileToPreferences");
    expect(profileClient).toContain("profileInputFromPreferences");
    expect(profileClient).toContain("bridge.onChange(");
    expect(profileClient).not.toMatch(/localStorage\.|window\.localStorage|PREFERENCES_STORAGE_KEY/);
  });

  it("stores appearance/visibility in preferences and passes appearance into game/HUD renderers", () => {
    const preferences = rendererSrc("app/preferences.ts");
    const renderer = rendererSrc("game/pixel-trail/renderer.ts");
    const hudScene = rendererSrc("game/pixel-trail/hud-scene.ts");
    const hud = rendererSrc("screens/hud.ts");
    const pixelTrail = rendererSrc("game/pixel-trail/pixel-trail.ts");
    const workoutGame = rendererSrc("screens/ride/workout-game-view.ts");
    const trailPreview = rendererSrc("game/pixel-trail/trail-preview.ts");
    expect(preferences).toContain("appearance: RiderAppearance");
    expect(preferences).toContain("visibility: ProfileVisibility");
    expect(preferences).toContain("leaderboardOptOut: boolean");
    expect(preferences).toContain("normalizeAppearance(r.appearance)");
    expect(renderer).toContain("appearance?: RiderAppearance");
    expect(renderer).toContain("paletteFor(appearance)");
    expect(renderer).toContain("drawCadeRider(ctx, b, visual, t, BIKE_X, ROAD_Y, layout.slope, RIDER_SCALE, appearance)");
    expect(renderer).toContain("colors.jersey");
    expect(renderer).toContain("colors.helmet");
    expect(renderer).toContain("colors.shorts");
    expect(renderer).toContain("colors.frame");
    expect(renderer).toContain("colors.accent");
    expect(renderer).toContain("colors.wheels");
    expect(hudScene).toContain("appearance?: RiderAppearance");
    expect(hudScene).toContain("drawCadeRider(ctx, b, visual, t, 0, 0, 0, 1, appearance)");
    expect(hud).toContain("this.prefs.appearance");
    expect(pixelTrail).toContain("drawScene(this.ctx, info, visual, this.animTimeS, scrollPx, this.prefs.appearance)");
    expect(workoutGame).toContain(
      "drawScene(this.ctx, info, visual, this.animTimeS, scrollPx, this.prefs.appearance)",
    );
    expect(trailPreview).toContain("loadPreferences().appearance");
  });

  it("ships the Appearance tab/view and rider privacy fields with responsive/motion CSS", () => {
    const sections = rendererSrc("screens/bike-locker/sections.ts");
    const locker = rendererSrc("screens/bike-locker.ts");
    const view = rendererSrc("screens/bike-locker/appearance-view.ts");
    const model = rendererSrc("screens/bike-locker/appearance-model.ts");
    const preview = rendererSrc("screens/bike-locker/appearance-preview.ts");
    const riderView = rendererSrc("screens/bike-locker/rider-view.ts");
    const css = rendererSrc("styles/bike-locker.css");
    expect(sections).toContain('{ id: "appearance", title: "Appearance", hint: "Rider & bike colours" }');
    expect(locker).toContain("new AppearanceView()");
    expect(locker).toContain("appearancePanel.appendChild(this.appearance.el)");
    expect(locker).toContain("this.appearance.dispose()");
    expect(view).toContain("new ProfileSyncStrip(");
    expect(view).toContain("updatePreferences({ appearance: result.appearance })");
    expect(view).toContain("drawRiderPreview(");
    expect(view).toContain('role="alert"');
    expect(view).toContain('aria-invalid');
    expect(view).toContain('data-appearance-action="reset"');
    expect(view).toContain('data-appearance-action="discard"');
    expect(view).toContain("novalidate");
    expect(view).not.toMatch(/@supabase|safeStorage|ipcRenderer|refresh_token|access_token|service_role/i);
    expect(model).not.toMatch(/localStorage|sessionStorage/);
    expect(model).toContain("validateAppearanceDraft");
    expect(preview).toContain("drawCadeRider(");
    expect(riderView).toContain("data-rider-visibility");
    expect(riderView).toContain("locker-rider-leaderboard");
    expect(riderView).toContain("data-rider-handle");
    expect(riderView).toContain("new ProfileSyncStrip(");
    expect(css).toContain(".appearance { max-width: 46rem; margin: 0 auto; }");
    expect(css).toContain(".appearance-preview {");
    expect(css).toContain(".appearance-swatch-btn[aria-pressed=\"true\"]");
    expect(css).toContain("@media (max-width: 680px)");
    expect(css).toContain(".appearance-row { flex-direction: column;");
    expect(css).toContain(".appearance-swatch-btn,");
    expect(css).toContain(".appearance-actions .primary { transition: none; }");
  });
});
