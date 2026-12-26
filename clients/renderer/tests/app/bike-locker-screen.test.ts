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
  it("exposes only the implemented History and Rider sections, History first", () => {
    expect(LOCKER_SECTIONS.map((section) => section.id)).toEqual(["history", "rider"]);
    expect(LOCKER_SECTIONS.map((section) => section.title)).toEqual(["History", "Rider"]);
    expect(LOCKER_SECTIONS[0]?.hint).toBe("Rides & progress");
    expect(LOCKER_SECTIONS[1]?.hint).toBe("Profile, FTP & units");
    expect(DEFAULT_LOCKER_SECTION).toBe("history");
  });

  it("does not ship dead Gear / Appearance / Account tabs in this step", () => {
    for (const dead of ["Gear", "Appearance", "Account"]) {
      expect(lockerTs).not.toContain(`>${dead}<`);
      expect(lockerTs).not.toContain(`"${dead.toLowerCase()}"`);
      expect(historyViewTs).not.toContain(`${dead} tab`);
    }
    // Tabs and panels are generated from the registry, not hard-coded copies.
    expect(lockerTs).toContain("LOCKER_SECTIONS.map(");
    expect(lockerTs).toContain('role="tablist"');
    expect(lockerTs).toContain('aria-orientation="vertical"');
    expect(lockerTs).toContain('role="tabpanel"');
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
    // No fake account/sign-in controls yet.
    expect(lockerTs).not.toMatch(/Sign in|Create account|log in|Sign out/i);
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
    expect(lockerTs).toContain('window.addEventListener("focus", this.onWindowFocus)');
    expect(lockerTs).toContain("this.history.refreshIfStale(3000)");
    expect(lockerTs).toContain("this.history.dispose()");
    expect(lockerTs).toContain("this.rider.dispose()");
  });
});

describe("Home entry + five-card-ready grid", () => {
  it("orders Home cards as Free Ride, Workouts, Bike Locker then Settings", () => {
    const screens = [...homeTs.matchAll(/class="home-card[^"]*"[^>]*data-screen="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(screens).toEqual(["ride", "workouts", "bike-locker", "settings"]);
    expect(homeTs).toContain("<span class=\"card-title\">Bike Locker</span>");
    expect(homeTs).toContain("Rider, gear &amp; ride history");
    expect(homeTs).toContain("BIKE_LOCKER_ICON");
    // Settings stays a normal card in row 2 column 1; no placeholder Friends card.
    expect(homeTs).not.toContain("Friends");
    expect(homeTs).not.toContain("home-card--wide");
  });

  it("keeps a 3-column grid where Settings sits cleanly in column 1 and Friends can fill column 2", () => {
    const cards = ruleBody(homeCss, ".home-cards {");
    expect(cards).toMatch(/grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
    expect(homeCss).not.toMatch(/grid-column:\s*(span|1\s*\/)/);
    expect(homeCss).not.toMatch(/home-card--wide/);
    // Four distinct card tints so the second-row Settings card keeps its blue identity.
    expect(homeCss).toContain(".home-card:nth-child(1) { --card-tint: var(--amber); }");
    expect(homeCss).toContain(".home-card:nth-child(2) { --card-tint: var(--accent); }");
    expect(homeCss).toContain(".home-card:nth-child(3) { --card-tint: var(--danger); }");
    expect(homeCss).toContain(".home-card:nth-child(4) { --card-tint: #8fb6ff; }");
    // Existing mobile stacking still collapses to a single column.
    const mobile = atRuleBody(homeCss, "@media (max-width: 760px)");
    expect(mobile).toContain(".home-cards { grid-template-columns: 1fr;");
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

  it("shows the local-mode note and no fake account controls", () => {
    expect(riderViewTs).toContain(
      "Signed out · saved on this device. Account sync comes later.",
    );
    expect(riderViewTs).not.toMatch(/Sign in|Create account|Sign out|password/i);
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
});
