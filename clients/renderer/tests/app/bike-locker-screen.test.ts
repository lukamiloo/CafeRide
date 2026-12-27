// Static contract tests for the Bike Locker shell, History / Rider views and
// the Home → Bike Locker entry (plus the 5-card-ready Home grid). The renderer
// test environment is DOM-free, so structure, wiring, copy and CSS rules are
// asserted from source like the No-nonsense cockpit layout contract.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCKER_SECTION,
  LOCKER_SECTIONS,
  isLockerSectionId,
} from "../../src/screens/bike-locker/sections";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

const homeTs = src("screens/home.ts");
const homeCss = src("styles/home.css");
const routerTs = src("app/router.ts");
const mainTs = src("main.ts");
const lockerTs = src("screens/bike-locker.ts");
const historyViewTs = src("screens/bike-locker/history-view.ts");
const historyModelTs = src("screens/bike-locker/history-model.ts");
const riderViewTs = src("screens/bike-locker/rider-view.ts");
const historyChartTs = src("screens/bike-locker/history-chart.ts");
const lockerCss = src("styles/bike-locker.css");

function atRuleBody(source: string, prelude: string): string {
  const index = source.indexOf(prelude);
  expect(index, `missing at-rule ${prelude}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", index);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`unbalanced at-rule ${prelude}`);
}

function ruleBody(source: string, selector: string): string {
  const index = source.indexOf(selector);
  expect(index, `missing CSS rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", index);
  const end = source.indexOf("}", open + 1);
  return source.slice(open + 1, end);
}

describe("Bike Locker section registry", () => {
  it("exposes the implemented History, Rider, Gear, Appearance and Account sections, History first", () => {
    expect(LOCKER_SECTIONS.map((section) => section.id)).toEqual([
      "history",
      "rider",
      "gear",
      "appearance",
      "account",
    ]);
    expect(LOCKER_SECTIONS.map((section) => section.title)).toEqual([
      "History",
      "Rider",
      "Gear",
      "Appearance",
      "Account",
    ]);
    expect(LOCKER_SECTIONS[0]?.hint).toBe("Rides & progress");
    expect(LOCKER_SECTIONS[1]?.hint).toBe("Profile, FTP & units");
    expect(LOCKER_SECTIONS[2]?.hint).toBe("Bikes, mileage & defaults");
    expect(LOCKER_SECTIONS[3]?.hint).toBe("Rider & bike colours");
    expect(LOCKER_SECTIONS[4]?.hint).toBe("Sign in & cloud sync");
    expect(DEFAULT_LOCKER_SECTION).toBe("history");
    expect(isLockerSectionId("account")).toBe(true);
    expect(isLockerSectionId("gear")).toBe(true);
    expect(isLockerSectionId("appearance")).toBe(true);
    expect(isLockerSectionId(null)).toBe(false);
  });

  it("ships Gear, Appearance and Account from the registry with no dead tabs", () => {
    expect(lockerTs).toContain("new GearView()");
    expect(lockerTs).toContain("gearPanel.appendChild(this.gear.el)");
    expect(lockerTs).toContain("this.gear.dispose()");
    expect(lockerTs).toContain("new AppearanceView()");
    expect(lockerTs).toContain("appearancePanel.appendChild(this.appearance.el)");
    expect(lockerTs).toContain("this.appearance.dispose()");
    expect(historyViewTs).not.toContain("Appearance tab");
    // Tabs and panels are generated from the registry, not hard-coded copies.
    expect(lockerTs).toContain("LOCKER_SECTIONS.map(");
    expect(lockerTs).toContain('role="tablist"');
    expect(lockerTs).toContain('aria-orientation="vertical"');
    expect(lockerTs).toContain('role="tabpanel"');
    // Tab clicks are validated against the registry, not a hard-coded id list.
    expect(lockerTs).toContain("if (isLockerSectionId(id)) this.setSection(id)");
  });
});

describe("Bike Locker shell screen", () => {
  it("declares the screen id, Home back button, header and local-mode note", () => {
    expect(lockerTs).toContain('this.el.id = "screen-bike-locker"');
    expect(lockerTs).toContain('class="bar"');
    expect(lockerTs).toContain('data-screen="home"');
    expect(lockerTs).toContain("<h1>");
    expect(lockerTs).toContain("Bike Locker</h1>");
    expect(lockerTs).toContain("saved on this device");
    expect(lockerTs).toContain("Local · signed out");
    // Header pill is driven by the main-process auth state (signed-in accent).
    expect(lockerTs).toContain("data-auth-pill");
    expect(lockerTs).toContain("data-auth-pill-text");
    expect(lockerTs).toContain("this.authPillTextEl.textContent = accountPillLabel(state)");
    expect(lockerTs).toContain('this.authPillEl.classList.toggle("is-signed-in", signedIn)');
    expect(lockerTs).toContain("this.rider.setAuthState(state)");
    // Account panel is mounted from the same registry-driven shell.
    expect(lockerTs).toContain("this.account = new AccountView()");
    expect(lockerTs).toContain("accountPanel.appendChild(this.account.el)");
    expect(lockerTs).toContain("this.account.dispose()");
    expect(lockerTs).not.toMatch(/signInWithPassword|signUp\(|safeStorage|access_token|refresh_token/);
  });

  it("wires accessible tabs with click + arrow/Home/End keyboard navigation", () => {
    expect(lockerTs).toContain('aria-selected=');
    expect(lockerTs).toContain("aria-controls=");
    expect(lockerTs).toContain("tabindex=");
    expect(lockerTs).toContain("tabIndex = active ? 0 : -1");
    expect(lockerTs).toContain('ev.key === "ArrowDown" || ev.key === "ArrowRight"');
    expect(lockerTs).toContain('ev.key === "ArrowUp" || ev.key === "ArrowLeft"');
    expect(lockerTs).toContain('ev.key === "Home"');
    expect(lockerTs).toContain('ev.key === "End"');
    expect(lockerTs).toContain("panel.hidden = panel.dataset.lockerPanel !== section");
    expect(lockerTs).toContain("this.tabButtons[next]?.focus()");
  });

  it("preserves the active section across visits and refreshes history on entry/focus", () => {
    expect(lockerTs).toContain("private activeSection: LockerSectionId = DEFAULT_LOCKER_SECTION");
    expect(lockerTs).toContain("this.activeSection = section");
    // onShow never resets activeSection; it refreshes history and re-syncs views.
    const onShow = lockerTs.slice(
      lockerTs.indexOf("onShow(): void"),
      lockerTs.indexOf("onHide(): void"),
    );
    expect(onShow).not.toMatch(/this\.activeSection = [^=]/);
    expect(onShow).toContain("void this.history.refresh()");
    expect(onShow).toContain('this.activeSection === "rider"');
    expect(onShow).toContain('this.activeSection === "history"');
    expect(onShow).toContain('this.activeSection === "gear"');
    expect(onShow).toContain('this.activeSection === "account"');
    expect(onShow).toContain("this.gear.onShow()");
    expect(onShow).toContain("this.account.onShow()");
    expect(lockerTs).toContain('window.addEventListener("focus", this.onWindowFocus)');
    expect(lockerTs).toContain("this.history.refreshIfStale(3000)");
    expect(lockerTs).toContain("this.history.dispose()");
    expect(lockerTs).toContain("this.rider.dispose()");
  });
});

describe("Home entry + five-card grid", () => {
  it("orders Home cards as Free Ride, Workouts, Bike Locker, Settings then Friends", () => {
    const screens = [...homeTs.matchAll(/class="home-card[^"]*"[^>]*data-screen="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(screens).toEqual(["ride", "workouts", "bike-locker", "settings", "friends"]);
    expect(homeTs).toContain("<span class=\"card-title\">Bike Locker</span>");
    expect(homeTs).toContain("Rider, gear &amp; ride history");
    expect(homeTs).toContain("BIKE_LOCKER_ICON");
    expect(homeTs).toContain("<span class=\"card-title\">Friends</span>");
    expect(homeTs).toContain("Friends &amp; leaderboards");
    expect(homeTs).not.toContain("home-card--wide");
  });

  it("keeps the 3-column top row and centers Settings + Friends at the same card width", () => {
    const cards = ruleBody(homeCss, ".home-cards {");
    expect(cards).toMatch(/grid-template-columns:\s*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
    const card = ruleBody(homeCss, ".home-card {");
    expect(card).toMatch(/grid-column:\s*span 2;/);
    expect(homeCss).toMatch(/\.home-card:nth-child\(4\) \{ grid-column: 2 \/ span 2; \}/);
    expect(homeCss).toMatch(/\.home-card:nth-child\(5\) \{ grid-column: 4 \/ span 2; \}/);
    expect(homeCss).not.toMatch(/home-card--wide/);
    // Five distinct card tints so Settings keeps blue and Friends is lavender.
    expect(homeCss).toContain(".home-card:nth-child(1) { --card-tint: var(--amber); }");
    expect(homeCss).toContain(".home-card:nth-child(2) { --card-tint: var(--accent); }");
    expect(homeCss).toContain(".home-card:nth-child(3) { --card-tint: var(--danger); }");
    expect(homeCss).toContain(".home-card:nth-child(4) { --card-tint: #8fb6ff; }");
    expect(homeCss).toContain(".home-card:nth-child(5) { --card-tint: #c4a3ff; }");
    // Existing mobile stacking still collapses to a single column with auto placement.
    const mobile = atRuleBody(homeCss, "@media (max-width: 760px)");
    expect(mobile).toContain(".home-cards { grid-template-columns: 1fr;");
    expect(mobile).toContain(
      ".home-card, .home-card:nth-child(4), .home-card:nth-child(5) { grid-column: auto; }",
    );
  });
});

describe("app routing", () => {
  it("registers the Bike Locker screen and route", () => {
    expect(routerTs).toContain('"home" | "ride" | "workouts" | "settings" | "bike-locker"');
    expect(mainTs).toContain('import "./styles/bike-locker.css";');
    expect(mainTs).toContain('import { BikeLockerScreen } from "./screens/bike-locker";');
    expect(mainTs).toContain("const bikeLockerScreen = new BikeLockerScreen();");
    expect(mainTs).toContain("bikeLockerScreen.el,");
    expect(mainTs).toContain('"bike-locker": bikeLockerScreen,');
  });

  it("lets explicit data-free-ride buttons open the Free Ride flow like the Home card", () => {
    expect(routerTs).toContain('target.dataset.freeRide === "true"');
    expect(routerTs).toContain("this.request(screen, { freeRide })");
  });
});

describe("History view contract", () => {
  it("loads local history through the typed bridge and handles plain browser dev", () => {
    expect(historyViewTs).toContain("localHistoryBridge()");
    expect(historyViewTs).toContain("loadHistoryData(bridge)");
    expect(historyViewTs).toContain('this.state = "unavailable"');
    expect(historyViewTs).toContain(
      "Local ride history is available in the desktop app.",
    );
    expect(historyViewTs).toContain('data-history-view="unavailable"');
    expect(historyViewTs).not.toContain("const activities = window.caferide!.activities");
  });

  it("shows loading, error/retry and a clear inviting empty state with real actions", () => {
    expect(historyViewTs).toContain("Loading your ride history…");
    expect(historyViewTs).toContain("Couldn't load your ride history");
    expect(historyViewTs).toContain('data-history-action="retry"');
    expect(historyViewTs).toContain("<h2>No rides yet</h2>");
    expect(historyViewTs).toContain(
      "Finish a workout or a Free Ride and it will show up here.",
    );
    expect(historyViewTs).toContain('data-screen="workouts">Start a workout</button>');
    expect(historyViewTs).toContain('data-screen="ride" data-free-ride="true">Free Ride</button>');
    // No fake/demo rides anywhere.
    expect(historyViewTs).not.toMatch(/demo|sample ride|mock ride/i);
  });

  it("renders the period filter, aria-live summary and Refresh action", () => {
    expect(historyViewTs).toContain("HISTORY_PERIODS.map(");
    expect(historyViewTs).toContain('aria-pressed=');
    expect(historyViewTs).toContain('aria-label="Progress period"');
    expect(historyViewTs).toContain('aria-live="polite"');
    expect(historyViewTs).toContain('data-history-action="refresh"');
    expect(historyViewTs).toContain('data-history-action="more"');
    expect(historyViewTs).toContain("historySummary(this.activities, this.period, nowMs, this.stats)");
    expect(historyViewTs).toContain(
      "buildHistoryChart(this.activities, this.period, nowMs, this.units)",
    );
    // Period changes only re-render progress, not the whole screen/list.
    const setPeriod = historyViewTs.slice(
      historyViewTs.indexOf("private setPeriod("),
      historyViewTs.indexOf("private renderProgress()"),
    );
    expect(setPeriod).toContain("this.renderProgress()");
    expect(setPeriod).not.toContain("renderRides");
    expect(setPeriod).not.toContain("refresh()");
  });

  it("re-renders history display when units change (without re-fetching)", () => {
    const prefHandler = historyViewTs.slice(
      historyViewTs.indexOf("onPreferencesChange((prefs)"),
      historyViewTs.indexOf("if (typeof ResizeObserver"),
    );
    expect(prefHandler).toContain("if (prefs.units === this.units) return;");
    expect(prefHandler).toContain("this.units = prefs.units;");
    expect(prefHandler).toContain("this.renderProgress();");
    expect(prefHandler).toContain("this.renderRides();");
    expect(prefHandler).not.toContain("refresh()");
  });

  it("renders expandable, keyboard-operable ride cards without injecting names as HTML", () => {
    expect(historyViewTs).toContain('toggle.setAttribute("aria-expanded", String(expanded))');
    expect(historyViewTs).toContain('toggle.setAttribute("aria-controls", detailId)');
    expect(historyViewTs).toContain('toggle.className = "ride-toggle"');
    expect(historyViewTs).toContain("<ul class=\"ride-list\" data-ride-list></ul>");
    expect(historyViewTs).toContain("title.textContent = rideTitle(activity)");
    expect(historyViewTs).toContain("detail.hidden = !expand");
    expect(historyViewTs).toContain("this.expanded.add(id)");
    expect(historyViewTs).toContain("sortActivitiesNewestFirst(this.activities)");
    expect(historyViewTs).toContain("slice(0, this.visibleCount)");
    // Ride details are built with DOM nodes + textContent (no innerHTML of ride data).
    const detailStart = historyViewTs.indexOf("private buildRideDetail(");
    const detailEnd = historyViewTs.indexOf("private onRideListClick");
    expect(historyViewTs.slice(detailStart, detailEnd)).not.toContain("innerHTML");
    // Future edit/delete actions have a marked home in the expanded panel.
    expect(historyViewTs).toContain("Future edit / delete / visibility actions");
  });

  it("delegates chart rendering to the SVG renderer with resize handling", () => {
    expect(historyViewTs).toContain("renderHistoryChart(this.chartSlotEl, series, this.units, width)");
    expect(historyViewTs).toContain("new ResizeObserver(() => this.onChartResize())");
    expect(historyChartTs).toContain('role: "img"');
    expect(historyChartTs).toContain('"aria-label": series.ariaLabel');
    expect(historyChartTs).toContain("document.createElementNS(SVG_NS");
    expect(historyChartTs).not.toMatch(/from ["'](d3|chart\.js|recharts|plotly)/i);
  });

  it("surfaces cloud sync status and Sync now in History without breaking local-first states", () => {
    const syncModelTs = src("screens/bike-locker/sync-model.ts");
    const syncBridgeTs = src("app/sync-bridge.ts");
    expect(historyViewTs).toContain("localSyncBridge()");
    expect(historyViewTs).toContain("localAuthBridge()");
    expect(historyViewTs).toContain("data-history-sync");
    expect(historyViewTs).toContain("data-history-sync-text");
    expect(historyViewTs).toContain('data-history-action="sync"');
    expect(historyViewTs).toContain("syncStripModel({");
    expect(historyViewTs).toContain("private async runSyncNow()");
    expect(historyViewTs).toContain("private handleSyncStatus(");
    expect(historyViewTs).toContain("private handleAuthState(");
    // A finished background/manual pass reloads history without a restart.
    expect(historyViewTs).toContain(
      'previous.state === "syncing" && status.state !== "syncing"',
    );
    expect(historyViewTs).toContain("void this.refresh();");
    expect(historyViewTs).toContain("this.renderSyncStrip()");
    // No direct network/Supabase in the renderer; only the typed bridge.
    expect(historyViewTs).not.toMatch(/@supabase|fetch\(|access_token|refresh_token/);
    expect(syncBridgeTs).toContain("window.caferide?.sync ?? null");
    expect(syncModelTs).toContain("Saved on this device");
    expect(syncModelTs).toContain("Synced · ${when}");
    expect(syncModelTs).toContain("pendingRidesLabel");
    expect(syncModelTs).toContain("Retry sync");
    expect(historyModelTs).toContain("rideSavedLabel");
    expect(historyModelTs).toContain("Synced from cloud");
    expect(historyModelTs).toContain("On this device · synced to cloud");
  });
});

describe("Rider view contract", () => {
  it("edits the existing preferences store through updatePreferences", () => {
    expect(riderViewTs).toContain("loadPreferences()");
    expect(riderViewTs).toContain("updatePreferences(result.patch)");
    expect(riderViewTs).toContain("onPreferencesChange((prefs)");
    expect(riderViewTs).not.toContain("localStorage");
    expect(riderViewTs).not.toContain("PREFERENCES_STORAGE_KEY");
  });

  it("labels every field, validates inline and announces errors / save state", () => {
    expect(riderViewTs).toContain('<label for="locker-rider-name">Rider name</label>');
    expect(riderViewTs).toContain('<label for="locker-rider-weight">Weight</label>');
    expect(riderViewTs).toContain('<label for="locker-rider-ftp">FTP</label>');
    expect(riderViewTs).toContain('id="locker-rider-units-label"');
    expect(riderViewTs).toContain('aria-labelledby="locker-rider-units-label"');
    expect(riderViewTs).toContain("aria-describedby=");
    expect(riderViewTs).toContain('role="alert"');
    expect(riderViewTs).toContain('role="status" aria-live="polite"');
    expect(riderViewTs).toContain('input.setAttribute("aria-invalid", "true")');
    expect(riderViewTs).toContain('this.setStatus("Saved to this device", "saved")');
    expect(riderViewTs).toContain('this.setStatus("Unsaved changes", "dirty")');
    expect(riderViewTs).toContain('novalidate');
  });

  it("updates the sync note from auth state, shows profile sync and owns no sign-in controls", () => {
    expect(riderViewTs).toContain(
      "Signed out · saved on this device. Sign in to sync your rider profile and appearance.",
    );
    expect(riderViewTs).toContain(
      "Signed in · rider details save here and sync with your account.",
    );
    expect(riderViewTs).toContain("setAuthState(state: AuthState | null): void");
    expect(riderViewTs).toContain("signedIn ? RIDER_NOTE_SIGNED_IN : RIDER_NOTE_SIGNED_OUT");
    expect(riderViewTs).toContain("new ProfileSyncStrip(");
    expect(riderViewTs).toContain("data-rider-visibility");
    expect(riderViewTs).toContain("locker-rider-leaderboard");
    expect(riderViewTs).not.toMatch(/type="password"|type="email"|signInWith|signUp\(|Create account|Sign out/i);
  });
});

describe("Account tab + auth bridge contract", () => {
  const repoFile = (relative: string): string =>
    readFileSync(path.resolve(here, "../../../..", relative), "utf8");
  const accountViewTs = src("screens/bike-locker/account-view.ts");
  const accountModelTs = src("screens/bike-locker/account-model.ts");
  const sectionsTs = src("screens/bike-locker/sections.ts");
  const authBridgeTs = src("app/auth-bridge.ts");
  const preloadTs = repoFile("clients/desktop/electron/preload.ts");
  const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
  const desktopMainTs = repoFile("clients/desktop/electron/main.ts");
  const authRuntimeTs = repoFile("clients/desktop/electron/auth-runtime.ts");
  const authServiceTs = repoFile("clients/desktop/electron/auth-service.ts");
  const rendererPkg = JSON.parse(
    repoFile("clients/renderer/package.json"),
  ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

  it("exposes a typed, sandbox-safe auth bridge from preload with no secrets in renderer code", () => {
    expect(preloadTs).toContain('"auth:get-state"');
    expect(preloadTs).toContain('"auth:sign-up"');
    expect(preloadTs).toContain('"auth:sign-in-password"');
    expect(preloadTs).toContain('"auth:sign-in-magic-link"');
    expect(preloadTs).toContain('"auth:sign-in-google"');
    expect(preloadTs).toContain('"auth:sign-out"');
    expect(preloadTs).toContain('"auth:cancel-pending"');
    expect(preloadTs).toContain('"auth:state-changed"');
    expect(preloadTs).toContain("ipcRenderer.removeListener(CH_AUTH_STATE_CHANGED, listener)");
    expect(preloadTs).not.toMatch(/service_role|SERVICE_ROLE|safeStorage|refresh_token/);
    expect(hudContractTs).toContain("auth: CaferideAuthBridge;");
    // The renderer workspace itself must not depend on supabase-js.
    expect(rendererPkg.dependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    expect(rendererPkg.devDependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    expect(authBridgeTs).toContain("window.caferide?.auth ?? null");
    expect(accountViewTs).not.toMatch(/@supabase|safeStorage|ipcRenderer|refresh_token|access_token|service_role/i);
    expect(accountModelTs).not.toMatch(/localStorage|sessionStorage/);
  });

  it("keeps the Supabase client, encrypted session and keychain usage in Electron main", () => {
    expect(desktopMainTs).toContain("registerAuthIpc({");
    expect(desktopMainTs).toContain("void authRuntime.service.init()");
    expect(desktopMainTs).toContain("authRuntime.dispose()");
    expect(desktopMainTs).toContain("win.webContents.send(AUTH_CHANNELS.stateChanged, state)");
    expect(authRuntimeTs).toContain("safeStorage.encryptString");
    expect(authRuntimeTs).toContain("safeStorage.decryptString");
    expect(authRuntimeTs).toContain("shell.openExternal");
    expect(authRuntimeTs).toContain("ipcMain.handle(channel, handler)");
    expect(authServiceTs).toContain('flowType: "pkce"');
    expect(authServiceTs).toContain("detectSessionInUrl: false");
    expect(authServiceTs).toContain("autoRefreshToken: true");
    // Auth service stays Electron-free so it can be unit-tested in plain Node.
    expect(authServiceTs).not.toMatch(/from ["']electron["']/);
  });

  it("wires cloud ride sync in main with a projected preload sync bridge and no tokens", () => {
    const syncRuntimeTs = repoFile("clients/desktop/electron/sync-runtime.ts");
    const syncServiceTs = repoFile("clients/desktop/electron/sync-service.ts");
    const syncClientTs = repoFile("clients/desktop/electron/sync-client.ts");
    const syncContractTs = repoFile("clients/desktop/electron/sync-contract.ts");
    const syncMappingTs = repoFile("clients/desktop/electron/sync-mapping.ts");
    const activityServiceTs = repoFile("clients/desktop/electron/activity-service.ts");
    // Preload exposes only the projected sync status surface over literal channels.
    expect(preloadTs).toContain('"sync:get-status"');
    expect(preloadTs).toContain('"sync:sync-now"');
    expect(preloadTs).toContain('"sync:status-changed"');
    expect(preloadTs).toContain("ipcRenderer.removeListener(CH_SYNC_STATUS_CHANGED, listener)");
    expect(hudContractTs).toContain("sync: CaferideSyncBridge;");
    expect(syncContractTs).toContain("pendingCount: number");
    expect(syncContractTs).toContain("lastSyncedAt: string | null");
    // Main wires auth changes -> sync (claim/viewer/scope) -> broadcasts.
    expect(desktopMainTs).toContain("syncRuntime?.handleAuthState(state)");
    expect(desktopMainTs).toContain("syncRuntime = registerSyncIpc({");
    expect(desktopMainTs).toContain("authService: authRuntime.service");
    expect(desktopMainTs).toContain("activityService.setViewer(userId)");
    expect(desktopMainTs).toContain("gearService.setViewer(userId)");
    expect(desktopMainTs).toContain("win.webContents.send(SYNC_CHANNELS.statusChanged, status)");
    expect(desktopMainTs).toContain("syncRuntime?.notifyActivityRecorded()");
    expect(desktopMainTs).toContain("syncRuntime?.dispose()");
    expect(syncRuntimeTs).toContain('ipcMain.handle(SYNC_CHANNELS.getStatus, onGetStatus)');
    expect(syncRuntimeTs).toContain('ipcMain.handle(SYNC_CHANNELS.syncNow, onSyncNow)');
    expect(syncRuntimeTs).toContain("options.authService.getCloudClient()");
    // Sync logic stays Electron-free/testable; tokens only flow through auth's client.
    expect(syncServiceTs).not.toMatch(/from ["']electron["']/);
    expect(syncServiceTs).not.toMatch(/access_token|refresh_token|anonKey|anon_key/);
    expect(syncClientTs).not.toMatch(/access_token|refresh_token|anonKey|anon_key/);
    expect(syncServiceTs).toContain("if (this.runPromise)");
    expect(syncServiceTs).toContain("sessionGeneration");
    expect(syncServiceTs).toContain("claimGuestActivitiesForUser");
    // Uploads upsert on the UUID primary key and always scope reads to user_id.
    expect(syncClientTs).toContain('upsert(rows, { onConflict: "id" })');
    expect(syncClientTs).toContain('.eq("user_id", userId)');
    expect(syncClientTs).toContain("safeOffset(offset) + safeLimit(limit) - 1");
    expect(syncMappingTs).not.toMatch(/from ["']electron["']/);
    // Activity IPC records for the active viewer (filling the default gear when
    // the summary has none) and History scopes reads.
    expect(activityServiceTs).toContain("setViewer(userId: string | null)");
    expect(activityServiceTs).toContain("store.getDefaultGear(this.getViewer())");
    expect(activityServiceTs).toContain("{ userId: this.viewerUserId }");
    expect(activityServiceTs).toContain("store.listActivities(normalized.value, viewer)");
    expect(activityServiceTs).toContain("store.activityStats(this.getViewer())");
  });

  it("renders unavailable, signed-out and signed-in states with accessible controls", () => {
    expect(accountViewTs).toContain("Cloud accounts aren't configured in this build");
    expect(accountViewTs).toContain("Everything in Bike Locker still works locally");
    expect(accountViewTs).toContain('data-account-panel="loading"');
    expect(accountViewTs).toContain('data-account-panel="unavailable"');
    expect(accountViewTs).toContain('data-account-panel="signed_out"');
    expect(accountViewTs).toContain('data-account-panel="signed_in"');
    expect(accountViewTs).toContain("Sign in to CafeRide");
    expect(accountViewTs).toContain("Create your CafeRide account");
    expect(accountViewTs).toContain("Email me a magic link");
    expect(accountViewTs).toContain("Continue with Google");
    expect(accountViewTs).toContain("Google sign-in isn't configured on this server.");
    expect(accountViewTs).toContain("Finish signing in with Google");
    expect(accountViewTs).toContain("Check your email for a sign-in link");
    expect(accountViewTs).toContain("Your account");
    expect(accountViewTs).toContain("Signed in");
    expect(accountViewTs).toContain("Sign out");
    expect(accountViewTs).toContain("Ride history, gear, rider profile, appearance and privacy sync to your account while you're signed in. Manage friends, leaderboards and blocked riders in Friends.");
    expect(accountViewTs).toContain("Sign in to back up your rides, gear, rider profile, appearance and privacy to your account and join friends leaderboards.");
    expect(accountViewTs).toContain("data-account-visibility");
    expect(accountViewTs).toContain('data-account-sync-status');
    expect(accountViewTs).toContain('data-account-sync-detail');
    expect(accountViewTs).toContain('data-account-action="sync-now"');
    expect(accountViewTs).toContain("localSyncBridge()");
    expect(accountViewTs).toContain("accountSyncModel(");
    expect(accountViewTs).toContain("Unavailable in this build");
    expect(accountViewTs).not.toMatch(/@supabase|auth\.getSession|refresh_token/);
    expect(accountViewTs).toContain('novalidate');
    expect(accountViewTs).toContain('role="alert"');
    expect(accountViewTs).toContain('role="status" aria-live="polite"');
    expect(accountViewTs).toContain('aria-busy');
    expect(accountViewTs).toContain('aria-pressed');
    expect(accountViewTs).toContain('aria-invalid');
    expect(accountViewTs).toContain('aria-hidden="true"');
    // User/profile data is written with textContent, never injected as HTML.
    expect(accountViewTs).toContain('this.nameEl.textContent = displayName');
    expect(accountViewTs).toContain('this.emailEl.textContent = email ?? "Not provided"');
    expect(accountViewTs).toContain('this.avatarEl.textContent = accountInitials(displayName)');
    // Busy states disable actions and clear typed passwords after success.
    expect(accountViewTs).toContain('this.form.setAttribute("aria-busy", String(this.busy !== null))');
    expect(accountViewTs).toContain('this.passwordInput.value = ""');
    // Account tab is part of the registry-driven sections module.
    expect(sectionsTs).toContain('{ id: "account", title: "Account", hint: "Sign in & cloud sync" }');
  });
});

describe("Bike Locker styles", () => {
  it("is responsive with sticky side nav collapsing to horizontal tabs", () => {
    const tablet = atRuleBody(lockerCss, "@media (max-width: 820px)");
    expect(tablet).toContain(".locker-shell { grid-template-columns: 1fr; }");
    expect(tablet).toContain("flex-direction: row;");
    expect(lockerCss).toContain(".locker-tab small { display: none; }");
    expect(lockerCss).toContain("@media (max-width: 680px)");
    expect(lockerCss).toContain("@media (max-width: 420px)");
  });

  it("has visible focus styles for tabs, controls, segmented buttons and ride toggles", () => {
    expect(lockerCss).toContain(".locker-tab:focus-visible { outline: 2px solid var(--amber)");
    expect(lockerCss).toContain(".locker-btn:focus-visible { outline: 2px solid var(--amber)");
    expect(lockerCss).toContain(".ride-toggle:focus-visible {");
    expect(lockerCss).toContain(".locker-seg button:focus-visible");
  });

  it("respects prefers-reduced-motion for panels, spinners, transitions and chart bars", () => {
    const reduced = atRuleBody(lockerCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(".locker-panel");
    expect(reduced).toContain(".ride-detail { animation: none; }");
    expect(reduced).toContain(".locker-spinner");
    expect(reduced).toContain("animation: none;");
    expect(reduced).toContain("transition: none;");
    expect(reduced).toContain(".chart-bar-fill");
  });

  it("styles the SVG chart bars, peak, zero stubs and empty chart", () => {
    expect(lockerCss).toContain("shape-rendering: crispEdges;");
    expect(lockerCss).toContain(".chart-bar.is-peak .chart-bar-fill");
    expect(lockerCss).toContain(".chart-bar-stub");
    expect(lockerCss).toContain(".chart-empty");
    expect(lockerCss).toContain(".chart-svg { display: block; width: 100%; height: auto;");
  });

  it("styles the signed-in pill, Account form/banners/profile and narrow-width layout", () => {
    expect(lockerCss).toContain(".locker-mode.is-signed-in");
    expect(lockerCss).toContain(".locker-mode-text {");
    expect(lockerCss).toContain(".account { max-width: 35rem; margin: 0 auto; }");
    expect(lockerCss).toContain(".account-input { width: 100%;");
    expect(lockerCss).toContain('.account-input[aria-invalid="true"]');
    expect(lockerCss).toContain(".account-banner.is-error");
    expect(lockerCss).toContain(".account-banner.is-info");
    expect(lockerCss).toContain(".account-pending");
    expect(lockerCss).toContain(".account-chip-dot");
    expect(lockerCss).toContain(".account-avatar");
    expect(lockerCss).toContain(".account-detail-row dd");
    const mobile = atRuleBody(lockerCss, "@media (max-width: 680px)");
    expect(mobile).toContain(".account-modes { width: 100%; }");
    expect(mobile).toContain(".account-modes button { flex: 1; }");
    expect(mobile).toContain(".account-detail-row { flex-direction: column; gap: 0.12rem; }");
    expect(mobile).toContain(".account-signout { width: 100%; }");
    expect(mobile).toContain(".account-sync-btn { width: 100%; }");
    const reduced = atRuleBody(lockerCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(".locker-spinner");
    expect(reduced).toContain(".locker-btn");
    expect(reduced).toContain("transition: none;");
  });

  it("styles the History sync strip tones and Account sync row", () => {
    expect(lockerCss).toContain(".history-sync {");
    expect(lockerCss).toContain(".history-sync-dot {");
    expect(lockerCss).toContain('.history-sync[data-sync-tone="ok"]');
    expect(lockerCss).toContain('.history-sync[data-sync-tone="busy"]');
    expect(lockerCss).toContain('.history-sync[data-sync-tone="warn"]');
    expect(lockerCss).toContain('.history-sync[data-sync-tone="error"]');
    expect(lockerCss).toContain(".history-sync-btn {");
    expect(lockerCss).toContain(".account-sync {");
    expect(lockerCss).toContain(".account-sync-detail {");
    expect(lockerCss).toContain(".account-sync-btn {");
  });
});

describe("Gear tab + local gear bridge contract", () => {
  const repoFile = (relative: string): string =>
    readFileSync(path.resolve(here, "../../../..", relative), "utf8");
  const gearViewTs = src("screens/bike-locker/gear-view.ts");
  const gearModelTs = src("screens/bike-locker/gear-model.ts");
  const gearBridgeTs = src("app/gear-bridge.ts");
  const historyViewTsLatest = src("screens/bike-locker/history-view.ts");
  const preloadTs = repoFile("clients/desktop/electron/preload.ts");
  const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
  const gearContractTs = repoFile("clients/desktop/electron/gear-contract.ts");
  const gearServiceTs = repoFile("clients/desktop/electron/gear-service.ts");
  const gearRuntimeTs = repoFile("clients/desktop/electron/gear-runtime.ts");
  const desktopMainTs = repoFile("clients/desktop/electron/main.ts");
  const sectionsTs = src("screens/bike-locker/sections.ts");

  it("exposes a typed, sandbox-safe gear bridge from preload with no secrets or supabase in renderer code", () => {
    expect(sectionsTs).toContain('{ id: "gear", title: "Gear", hint: "Bikes, mileage & defaults" }');
    expect(gearContractTs).toContain('list: "gear:list"');
    expect(gearContractTs).toContain('save: "gear:save"');
    expect(gearContractTs).toContain('remove: "gear:remove"');
    expect(gearContractTs).toContain('setDefault: "gear:set-default"');
    expect(gearContractTs).toContain("interface CaferideGearBridge");
    expect(preloadTs).toContain('const CH_GEAR_LIST: GearChannel = "gear:list";');
    expect(preloadTs).toContain('const CH_GEAR_SAVE: GearChannel = "gear:save";');
    expect(preloadTs).toContain('const CH_GEAR_REMOVE: GearChannel = "gear:remove";');
    expect(preloadTs).toContain('const CH_GEAR_SET_DEFAULT: GearChannel = "gear:set-default";');
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_GEAR_SAVE, input)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_GEAR_SET_DEFAULT, id)");
    expect(preloadTs).toContain("gear,\n  profile,\n  social,\n  strava,\n};");
    expect(hudContractTs).toContain("gear: CaferideGearBridge;");
    expect(gearBridgeTs).toContain("window.caferide?.gear ?? null");
    expect(gearViewTs).not.toMatch(/@supabase|safeStorage|ipcRenderer|refresh_token|access_token|service_role/i);
    expect(gearModelTs).not.toMatch(/localStorage|sessionStorage/);
    // Main owns validation, SQLite and sync queueing; IPC never throws.
    expect(gearRuntimeTs).toContain("ipcMain.handle(GEAR_CHANNELS.save");
    expect(gearRuntimeTs).toContain("ipcMain.handle(GEAR_CHANNELS.setDefault");
    expect(gearRuntimeTs).toContain("hooks.onChanged?.()");
    expect(gearServiceTs).toContain("openLocalActivityStore");
    expect(gearServiceTs).toContain("store.saveGear(");
    expect(gearServiceTs).toContain("store.setDefaultGear(");
    expect(gearServiceTs).toContain("store.removeGear(");
    expect(gearServiceTs).toContain('code: "not_found"');
    expect(desktopMainTs).toContain("const gearService = new GearService();");
    expect(desktopMainTs).toContain("registerGearIpc(gearService, {");
    expect(desktopMainTs).toContain("syncRuntime?.notifyGearChanged()");
    expect(desktopMainTs).toContain("unregisterGearIpc();");
  });

  it("renders accessible gear states, form controls and safe text-only content", () => {
    expect(gearViewTs).toContain("Loading your gear…");
    expect(gearViewTs).toContain("Gear lives in the desktop app");
    expect(gearViewTs).toContain("Couldn't load your gear");
    expect(gearViewTs).toContain("Try again");
    expect(gearViewTs).toContain("No gear yet");
    expect(gearViewTs).toContain("Add gear");
    expect(gearViewTs).toContain("data-gear-form");
    expect(gearViewTs).toContain('data-gear-view="loading"');
    expect(gearViewTs).toContain('data-gear-view="unavailable"');
    expect(gearViewTs).toContain('data-gear-view="error"');
    expect(gearViewTs).toContain('data-gear-view="content"');
    expect(gearViewTs).toContain('data-gear-empty');
    expect(gearViewTs).toContain('data-gear-list');
    expect(gearViewTs).toContain("data-gear-sync-text");
    expect(gearViewTs).toContain('role="alert"');
    expect(gearViewTs).toContain('role="status" aria-live="polite"');
    expect(gearViewTs).toContain('aria-busy');
    expect(gearViewTs).toContain('aria-pressed');
    expect(gearViewTs).toContain('aria-invalid');
    expect(gearViewTs).toContain("novalidate");
    // Accessible labels + fields for the add/edit form.
    for (const id of [
      "locker-gear-name",
      "locker-gear-brand",
      "locker-gear-model",
      "locker-gear-color",
    ]) {
      expect(gearViewTs).toContain(`for="${id}"`);
    }
    expect(gearViewTs).toContain('for="locker-gear-name"');
    expect(gearViewTs).toContain("data-gear-kind");
    expect(gearViewTs).toContain("data-gear-swatches");
    expect(gearViewTs).toContain("data-gear-default");
    expect(gearViewTs).toContain("data-gear-retired");
    expect(gearViewTs).toContain('data-gear-action="save"');
    expect(gearViewTs).toContain('data-gear-action="cancel"');
    // Two-step inline delete confirmation + default/retire actions.
    expect(gearViewTs).toContain('"confirm-delete"');
    expect(gearViewTs).toContain('"cancel-delete"');
    expect(gearViewTs).toContain('dataset.gearAction = action');
    expect(gearViewTs).toContain('confirm.dataset.gearConfirm = "true"');
    expect(gearViewTs).toContain("gear-swatch");
    expect(gearViewTs).toContain("gear-mileage-value");
    expect(gearViewTs).toContain("gearMileageText(gear, this.units, 1)");
    // User-entered values are written with textContent, never injected as HTML.
    expect(gearViewTs).toContain("name.textContent = gear.name");
    expect(gearViewTs).toContain("kindBadge.textContent = gearKindLabel(gear.kind)");
    expect(gearViewTs).not.toMatch(/innerHTML\s*\+?=\s*[^`]*\$\{gear\./);
    // Sync strip + units refresh + auth scope change are wired.
    expect(gearViewTs).toContain("gearSyncModel({");
    expect(gearViewTs).toContain("localSyncBridge()");
    expect(gearViewTs).toContain("localAuthBridge()");
    expect(gearViewTs).toContain("localGearBridge()");
    expect(gearViewTs).toContain("onPreferencesChange((prefs) => {");
    expect(gearViewTs).toContain("this.units = prefs.units;");
    expect(gearViewTs).toContain("this.pendingDeleteId = null;");
    expect(gearViewTs).toContain("this.closeForm(true);");
  });

  it("shows the linked gear name in History ride detail via the gear bridge", () => {
    expect(historyViewTsLatest).toContain("localGearBridge()");
    expect(historyViewTsLatest).toContain("this.gearNames.get(activity.gearId)");
    expect(historyViewTsLatest).toContain("rideDetail(activity, this.units, gearName)");
    expect(historyViewTsLatest).toContain("refreshGearNames()");
    expect(historyModelTs).toContain('{ label: "Gear", value: activity.gearId !== null && linkedGear ? linkedGear : EMPTY_VALUE }');
  });

  it("styles the Gear cards, form, swatches and responsive layout", () => {
    expect(lockerCss).toContain(".gear { max-width: 42rem; margin: 0 auto; }");
    expect(lockerCss).toContain(".gear-card {");
    expect(lockerCss).toContain(".gear-card.is-default");
    expect(lockerCss).toContain(".gear-card.is-retired");
    expect(lockerCss).toContain(".gear-swatch {");
    expect(lockerCss).toContain(".gear-swatch.is-none");
    expect(lockerCss).toContain(".gear-badge--default");
    expect(lockerCss).toContain(".gear-badge--retired");
    expect(lockerCss).toContain(".gear-kind[data-kind=\"trainer\"]");
    expect(lockerCss).toContain(".gear-mileage-value {");
    expect(lockerCss).toContain(".gear-confirm {");
    expect(lockerCss).toContain(".gear-form-grid {");
    expect(lockerCss).toContain(".gear-swatch-btn[aria-pressed=\"true\"]");
    expect(lockerCss).toContain(".gear-swatch-btn:focus-visible");
    expect(lockerCss).toContain(".gear-check input:focus-visible");
    expect(lockerCss).toContain(".gear-toggles {");
    expect(lockerCss).toContain(".gear-action--danger");
    const mobile = atRuleBody(lockerCss, "@media (max-width: 680px)");
    expect(mobile).toContain(".gear-form-grid { grid-template-columns: 1fr; }");
    expect(mobile).toContain(".gear-toggles { grid-template-columns: 1fr; }");
    expect(mobile).toContain(".gear-add-btn { width: 100%; }");
    const narrow = atRuleBody(lockerCss, "@media (max-width: 420px)");
    expect(narrow).toContain(".gear-action { flex: 1 1 auto; }");
    const reduced = atRuleBody(lockerCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(".gear-swatch-btn { transition: none; }");
  });
});
