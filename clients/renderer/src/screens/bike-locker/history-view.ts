// Bike Locker → History view: local-first ride history & progress with cloud
// sync status. Loads rides through the Step 1 activity IPC bridge and renders
// the period summary, SVG progress chart, expandable ride cards, empty/
// unavailable/error states plus a subtle sync strip / Sync now action that
// refreshes rides when a background or manual sync finishes.
import { loadPreferences, onPreferencesChange, type Units } from "../../app/preferences";
import { localAuthBridge } from "../../app/auth-bridge";
import { localGearBridge } from "../../app/gear-bridge";
import { localStravaBridge } from "../../app/strava-bridge";
import { localSyncBridge } from "../../app/sync-bridge";
import type { ActivityStats, LocalActivity } from "../../../../desktop/electron/activity-contract";
import type { AuthState, CaferideAuthBridge } from "../../../../desktop/electron/auth-contract";
import type {
  CaferideStravaBridge,
  StravaState,
} from "../../../../desktop/electron/strava-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../../desktop/electron/sync-contract";
import {
  DEFAULT_HISTORY_PERIOD,
  EMPTY_VALUE,
  HISTORY_PERIODS,
  buildHistoryChart,
  formatDistance,
  formatElevationGain,
  formatPower,
  formatRideDateTime,
  formatTotalDuration,
  formatUpdatedLabel,
  historyPeriodInfo,
  historySummary,
  historySummaryText,
  isHistoryPeriod,
  rideDetail,
  rideKind,
  rideKindLabel,
  rideMetrics,
  rideTitle,
  sortActivitiesNewestFirst,
  type HistoryChartData,
  type HistoryPeriod,
} from "./history-model";
import { renderHistoryChart } from "./history-chart";
import { loadHistoryData, localHistoryBridge } from "./history-data";
import {
  stravaUploadStatusLabel,
  stravaUploadTone,
} from "./strava-model";
import { syncStripModel } from "./sync-model";

const RIDES_PAGE_SIZE = 50;

const EMPTY_BIKE_ICON = `
  <svg viewBox="0 0 34 20" aria-hidden="true">
    <rect x="2" y="11" width="4" height="1" fill="#4fd1c5"/>
    <rect x="1" y="12" width="1" height="4" fill="#4fd1c5"/>
    <rect x="6" y="12" width="1" height="4" fill="#4fd1c5"/>
    <rect x="2" y="16" width="4" height="1" fill="#4fd1c5"/>
    <rect x="26" y="11" width="4" height="1" fill="#4fd1c5"/>
    <rect x="25" y="12" width="1" height="4" fill="#4fd1c5"/>
    <rect x="30" y="12" width="1" height="4" fill="#4fd1c5"/>
    <rect x="26" y="16" width="4" height="1" fill="#4fd1c5"/>
    <rect x="8" y="5" width="5" height="1" fill="#f6c85f"/>
    <rect x="10" y="6" width="1" height="8" fill="#fb7185"/>
    <rect x="11" y="9" width="9" height="1" fill="#fb7185"/>
    <rect x="10" y="11" width="9" height="1" fill="#fb7185"/>
    <rect x="19" y="6" width="1" height="9" fill="#fb7185"/>
    <rect x="17" y="5" width="5" height="1" fill="#f6c85f"/>
    <rect x="24" y="9" width="2" height="1" fill="#fb7185"/>
    <rect x="25" y="10" width="1" height="3" fill="#fb7185"/>
    <rect x="15" y="10" width="2" height="1" fill="#f6c85f"/>
    <rect x="15" y="11" width="1" height="3" fill="#f6c85f"/>
    <rect x="14" y="13" width="3" height="1" fill="#4fd1c5"/>
  </svg>`;

const DESKTOP_ICON = `
  <svg viewBox="0 0 28 22" aria-hidden="true">
    <rect x="3" y="2" width="22" height="14" fill="#4fd1c5"/>
    <rect x="4" y="3" width="20" height="12" fill="#101624"/>
    <rect x="6" y="5" width="7" height="1" fill="#4fd1c5"/>
    <rect x="6" y="7" width="12" height="1" fill="#f1e4cf" opacity=".45"/>
    <rect x="6" y="9" width="9" height="1" fill="#f1e4cf" opacity=".3"/>
    <rect x="6" y="11" width="5" height="1" fill="#f6c85f"/>
    <rect x="2" y="16" width="24" height="2" fill="#4fd1c5"/>
    <rect x="1" y="18" width="26" height="1" fill="#101624"/>
    <rect x="11" y="16" width="6" height="1" fill="#101624"/>
  </svg>`;

type HistoryState = "idle" | "loading" | "unavailable" | "error" | "ready";

type SummaryKey = "rides" | "distance" | "time" | "elevation" | "power";

const SUMMARY_TILES: ReadonlyArray<{
  key: SummaryKey;
  label: string;
  title?: string;
}> = [
  { key: "rides", label: "Rides" },
  { key: "distance", label: "Distance" },
  { key: "time", label: "Time" },
  { key: "elevation", label: "Elevation" },
  {
    key: "power",
    label: "Avg power",
    title: "Duration-weighted average across rides that recorded power",
  },
];

export class HistoryView {
  readonly el: HTMLElement;

  private readonly loadingEl: HTMLElement;
  private readonly unavailableEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly toolbarEl: HTMLElement;
  private readonly updatedEl: HTMLElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly errorMessageEl: HTMLElement;
  private readonly refreshErrorEl: HTMLElement;
  private readonly syncStripEl: HTMLElement;
  private readonly syncTextEl: HTMLElement;
  private readonly syncBtn: HTMLButtonElement;
  private readonly syncBridge: CaferideSyncBridge | null;
  private readonly authBridge: CaferideAuthBridge | null;
  private readonly stravaBridge: CaferideStravaBridge | null;
  private readonly emptyEl: HTMLElement;
  private readonly filledEl: HTMLElement;
  private readonly periodCaptionEl: HTMLElement;
  private readonly periodButtons: HTMLButtonElement[];
  private readonly summaryValues = new Map<SummaryKey, { tile: HTMLElement; value: HTMLElement }>();
  private readonly summaryLiveEl: HTMLElement;
  private readonly chartTitleEl: HTMLElement;
  private readonly chartSubtitleEl: HTMLElement;
  private readonly chartSlotEl: HTMLElement;
  private readonly chartPeakEl: HTMLElement;
  private readonly ridesSubEl: HTMLElement;
  private readonly rideListEl: HTMLUListElement;
  private readonly moreBtn: HTMLButtonElement;

  private state: HistoryState = "idle";
  private activities: LocalActivity[] = [];
  private total = 0;
  private truncated = false;
  private stats: ActivityStats | null = null;
  private period: HistoryPeriod = DEFAULT_HISTORY_PERIOD;
  private loaded = false;
  private loading = false;
  private loadSeq = 0;
  private lastUpdatedMs: number | null = null;
  private refreshError: string | null = null;
  private loadError: string | null = null;
  private visibleCount = RIDES_PAGE_SIZE;
  private readonly expanded = new Set<string>();
  private units: Units = loadPreferences().units;
  private series: HistoryChartData | null = null;
  private chartRenderedWidth = -1;
  private resizeObserver: ResizeObserver | null = null;
  private usingWindowResize = false;
  private syncStatus: SyncStatus | null = null;
  private authState: AuthState | null = null;
  private authKnown = false;
  private syncRequestBusy = false;
  private syncRequestError: string | null = null;
  private stravaState: StravaState | null = null;
  private stravaActionId: string | null = null;
  private stravaActionError: { activityId: string; message: string } | null = null;
  // Gear id -> name for the expanded ride detail's Gear row (from the local
  // gear bridge, scoped to the same viewer as History).
  private gearNames = new Map<string, string>();
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "history";
    const periodButtonsHtml = HISTORY_PERIODS.map(
      (period) =>
        `<button type="button" data-period="${period.id}" aria-pressed="${
          period.id === this.period ? "true" : "false"
        }" class="${period.id === this.period ? "active" : ""}">${period.label}</button>`,
    ).join("");
    const summaryTilesHtml = SUMMARY_TILES.map(
      (tile) => `
        <div class="summary-tile summary-tile--${tile.key}" data-summary="${tile.key}"${
          tile.title ? ` title="${tile.title}"` : ""
        }>
          <span class="summary-label">${tile.label}</span>
          <span class="summary-value" data-summary-value>${EMPTY_VALUE}</span>
        </div>`,
    ).join("");

    this.el.innerHTML = `
      <div class="history-toolbar" data-history-toolbar hidden>
        <span class="history-updated" data-history-updated role="status" aria-live="polite"></span>
        <button class="locker-btn history-refresh" type="button" data-history-action="refresh">
          <span class="history-refresh-icon" aria-hidden="true">↻</span>
          <span>Refresh</span>
        </button>
      </div>

      <div class="locker-state history-loading" data-history-view="loading" role="status">
        <span class="locker-spinner" aria-hidden="true"></span>
        <p>Loading your ride history…</p>
      </div>

      <div class="locker-state history-unavailable" data-history-view="unavailable" hidden>
        <span class="locker-state-art" aria-hidden="true">${DESKTOP_ICON}</span>
        <h2>Ride history lives in the desktop app</h2>
        <p>Local ride history is available in the desktop app. Finish a workout or a Free Ride there and it will show up here.</p>
      </div>

      <div class="locker-state history-error" data-history-view="error" hidden>
        <span class="locker-state-badge is-error" aria-hidden="true">!</span>
        <h2>Couldn't load your ride history</h2>
        <p data-history-error-message></p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-history-action="retry">Try again</button>
        </div>
      </div>

      <div class="history-content" data-history-view="content" hidden>
        <div class="history-sync" data-history-sync data-sync-tone="local" hidden>
          <span class="history-sync-dot" aria-hidden="true"></span>
          <span class="history-sync-text" data-history-sync-text role="status" aria-live="polite">Saved on this device</span>
          <button class="locker-btn history-sync-btn" type="button" data-history-action="sync" hidden>Sync now</button>
        </div>
        <div class="error-banner history-refresh-error" data-history-refresh-error role="alert" hidden></div>

        <div class="locker-card history-empty" data-history-empty hidden>
          <span class="history-empty-art" aria-hidden="true">${EMPTY_BIKE_ICON}</span>
          <h2>No rides yet</h2>
          <p>Finish a workout or a Free Ride and it will show up here. Your rides are saved on this computer.</p>
          <div class="locker-state-actions">
            <button class="primary" type="button" data-screen="workouts">Start a workout</button>
            <button class="locker-btn locker-btn--accent" type="button" data-screen="ride" data-free-ride="true">Free Ride</button>
          </div>
        </div>

        <div class="history-filled" data-history-filled hidden>
          <section class="locker-card progress-card" aria-labelledby="locker-history-progress-title">
            <div class="progress-head">
              <div class="progress-heading">
                <h2 id="locker-history-progress-title">Progress</h2>
                <p data-history-period-caption></p>
              </div>
              <div class="locker-seg history-periods" role="group" aria-label="Progress period" data-history-periods>
                ${periodButtonsHtml}
              </div>
            </div>
            <div class="summary-grid" data-history-summary>
              ${summaryTilesHtml}
            </div>
            <p class="sr-only" data-history-live aria-live="polite"></p>
            <figure class="history-chart">
              <figcaption class="chart-head">
                <h3 data-chart-title>Distance over time</h3>
                <p data-chart-subtitle></p>
              </figcaption>
              <div class="chart-slot" data-chart-slot></div>
              <p class="chart-peak" data-chart-peak hidden></p>
            </figure>
          </section>

          <section class="rides-section" aria-labelledby="locker-history-rides-title">
            <header class="rides-head">
              <div class="rides-heading">
                <h2 id="locker-history-rides-title">Ride history</h2>
                <p data-rides-sub></p>
              </div>
            </header>
            <ul class="ride-list" data-ride-list></ul>
            <button class="locker-btn history-more" type="button" data-history-action="more" hidden></button>
          </section>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.loadingEl = q('[data-history-view="loading"]');
    this.unavailableEl = q('[data-history-view="unavailable"]');
    this.errorEl = q('[data-history-view="error"]');
    this.contentEl = q('[data-history-view="content"]');
    this.toolbarEl = q("[data-history-toolbar]");
    this.updatedEl = q("[data-history-updated]");
    this.refreshBtn = q<HTMLButtonElement>('[data-history-action="refresh"]');
    this.errorMessageEl = q("[data-history-error-message]");
    this.refreshErrorEl = q("[data-history-refresh-error]");
    this.syncStripEl = q("[data-history-sync]");
    this.syncTextEl = q("[data-history-sync-text]");
    this.syncBtn = q<HTMLButtonElement>('[data-history-action="sync"]');
    this.emptyEl = q("[data-history-empty]");
    this.filledEl = q("[data-history-filled]");
    this.periodCaptionEl = q("[data-history-period-caption]");
    this.summaryLiveEl = q("[data-history-live]");
    this.chartTitleEl = q("[data-chart-title]");
    this.chartSubtitleEl = q("[data-chart-subtitle]");
    this.chartSlotEl = q("[data-chart-slot]");
    this.chartPeakEl = q("[data-chart-peak]");
    this.ridesSubEl = q("[data-rides-sub]");
    this.rideListEl = q<HTMLUListElement>("[data-ride-list]");
    this.moreBtn = q<HTMLButtonElement>('[data-history-action="more"]');

    for (const tile of SUMMARY_TILES) {
      const tileEl = q(`[data-summary="${tile.key}"]`);
      this.summaryValues.set(tile.key, {
        tile: tileEl,
        value: tileEl.querySelector("[data-summary-value]") as HTMLElement,
      });
    }

    this.periodButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-period]")];
    for (const btn of this.periodButtons) {
      const onClick = (): void => {
        const period = btn.dataset.period;
        if (isHistoryPeriod(period)) this.setPeriod(period);
      };
      btn.addEventListener("click", onClick);
      this.disposers.push(() => btn.removeEventListener("click", onClick));
    }

    const onRefresh = (): void => {
      void this.refresh();
    };
    const onRetry = (): void => {
      void this.refresh();
    };
    const onMore = (): void => {
      this.visibleCount += RIDES_PAGE_SIZE;
      this.renderRides();
    };
    const onSyncNow = (): void => {
      void this.runSyncNow();
    };
    this.refreshBtn.addEventListener("click", onRefresh);
    this.moreBtn.addEventListener("click", onMore);
    this.syncBtn.addEventListener("click", onSyncNow);
    const retryBtn = q<HTMLButtonElement>('[data-history-action="retry"]');
    retryBtn.addEventListener("click", onRetry);
    this.disposers.push(() => {
      this.refreshBtn.removeEventListener("click", onRefresh);
      this.moreBtn.removeEventListener("click", onMore);
      this.syncBtn.removeEventListener("click", onSyncNow);
      retryBtn.removeEventListener("click", onRetry);
    });

    this.rideListEl.addEventListener("click", this.onRideListClick);
    this.rideListEl.addEventListener("click", this.onStravaActionClick);
    this.disposers.push(() => {
      this.rideListEl.removeEventListener("click", this.onRideListClick);
      this.rideListEl.removeEventListener("click", this.onStravaActionClick);
    });

    this.disposers.push(
      onPreferencesChange((prefs) => {
        if (prefs.units === this.units) return;
        this.units = prefs.units;
        if (this.state === "ready" && this.activities.length > 0) {
          this.renderProgress();
          this.renderRides();
        }
      }),
    );

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.onChartResize());
      this.resizeObserver.observe(this.chartSlotEl);
    } else {
      window.addEventListener("resize", this.onChartResize);
      this.usingWindowResize = true;
    }

    // Cloud sync status + auth scope feed the sync strip and trigger a refresh
    // when a background or manual sync pass finishes (or the account changes).
    this.syncBridge = localSyncBridge();
    this.authBridge = localAuthBridge();
    this.stravaBridge = localStravaBridge();
    this.subscribeSync();
    this.subscribeAuth();
    this.subscribeStrava();

    this.renderState();
  }

  private subscribeStrava(): void {
    const bridge = this.stravaBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((state) => this.handleStravaState(state));
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot getState read below.
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleStravaState(state);
        })
        .catch(() => {
          // Strava status is non-fatal for History.
        });
    } catch {
      // Strava status is non-fatal for History.
    }
  }

  private handleStravaState(state: StravaState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    this.stravaState = state;
    if (this.state === "ready" && this.activities.length > 0) this.renderRides();
  }

  private async refreshStravaState(): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge) return;
    try {
      const state = await Promise.resolve(bridge.refresh());
      if (!this.disposed) this.handleStravaState(state);
    } catch {
      // Keep the last broadcast state.
    }
  }

  private subscribeSync(): void {
    const bridge = this.syncBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((status) => this.handleSyncStatus(status));
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot status read below.
    }
    try {
      void Promise.resolve(bridge.getStatus())
        .then((status) => {
          if (!this.disposed) this.handleSyncStatus(status, true);
        })
        .catch(() => {
          // Keep the local-only strip; sync status is non-fatal.
        });
    } catch {
      // Keep the local-only strip.
    }
  }

  private subscribeAuth(): void {
    const bridge = this.authBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((state) => this.handleAuthState(state));
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot state read below.
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          // Keep the last known scope; sync status still reports signedIn.
        });
    } catch {
      // Keep the last known scope.
    }
  }

  private handleSyncStatus(status: SyncStatus, initial = false): void {
    if (this.disposed || !status || typeof status !== "object") return;
    const previous = this.syncStatus;
    this.syncStatus = status;
    this.renderSyncStrip();
    // A pass that was syncing just finished (background, retry or focus):
    // reload local history so uploaded/downloaded rides appear without restart.
    if (!initial && previous && previous.state === "syncing" && status.state !== "syncing") {
      void this.refresh();
    }
  }

  private handleAuthState(state: AuthState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    const previous = this.authState;
    this.authState = state;
    const wasSignedIn = previous?.status === "signed_in";
    const wasUserId = previous?.user?.id ?? null;
    const signedIn = state.status === "signed_in";
    const userId = state.user?.id ?? null;
    this.renderSyncStrip();
    if (this.authKnown && (wasSignedIn !== signedIn || wasUserId !== userId)) {
      // Account switch / sign-out / sign-in changes the visible ride scope.
      this.stravaActionError = null;
      this.stravaActionId = null;
      if (!signedIn) this.stravaState = null;
      void this.refresh();
    }
    this.authKnown = true;
  }

  private isSignedIn(): boolean {
    if (this.authState) return this.authState.status === "signed_in";
    return this.syncStatus?.signedIn ?? false;
  }

  private renderSyncStrip(): void {
    if (!this.syncBridge) {
      this.syncStripEl.hidden = true;
      return;
    }
    const signedIn = this.isSignedIn();
    const model = syncStripModel({
      status: this.syncStatus,
      signedIn,
      requestBusy: this.syncRequestBusy,
      requestError: this.syncRequestError,
      nowMs: Date.now(),
    });
    this.syncStripEl.hidden = false;
    this.syncStripEl.dataset.syncTone = model.tone;
    this.syncTextEl.textContent = model.text;
    this.syncBtn.hidden = !model.showAction;
    this.syncBtn.disabled = model.actionDisabled;
    this.syncBtn.textContent = model.actionLabel;
    this.syncBtn.setAttribute("aria-busy", String(model.busy));
  }

  // Manual "Sync now": run a pass through main, then reload rides so uploaded
  // and newly downloaded cloud rides show immediately. Never throws.
  private async runSyncNow(): Promise<void> {
    const bridge = this.syncBridge;
    if (!bridge || this.syncRequestBusy) return;
    this.syncRequestBusy = true;
    this.syncRequestError = null;
    this.renderSyncStrip();
    let failed = false;
    try {
      const status = await Promise.resolve(bridge.syncNow());
      if (this.disposed) return;
      if (status && typeof status === "object") this.syncStatus = status;
    } catch {
      failed = true;
    }
    if (this.disposed) return;
    this.syncRequestBusy = false;
    if (failed) this.syncRequestError = "Couldn't sync right now. Try again.";
    this.renderSyncStrip();
    if (!failed) await this.refresh();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadSeq += 1;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.usingWindowResize) window.removeEventListener("resize", this.onChartResize);
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  // Called when the Bike Locker screen becomes visible or History is selected.
  onShown(): void {
    if (this.state === "ready" && this.activities.length > 0) {
      if (this.chartSlotEl.clientWidth > 0) this.renderChart();
    }
    if (this.stravaBridge) void this.refreshStravaState();
    // Gear could have been renamed/added/deleted on the Gear tab while History
    // was hidden: refresh the id->name map and repaint ride details if it moved.
    void this.refreshGearNames().then((changed) => {
      if (changed && !this.disposed && this.state === "ready" && this.activities.length > 0) {
        this.renderRides();
      }
    });
  }

  // Loads the viewer's gear list (all states, including retired) for ride
  // detail names. Without a gear bridge or on error the last known names stay.
  private async refreshGearNames(): Promise<boolean> {
    const bridge = localGearBridge();
    if (!bridge) return false;
    try {
      const result = await Promise.resolve(bridge.list());
      if (this.disposed || !result || !result.ok || !Array.isArray(result.gear)) return false;
      const next = new Map<string, string>();
      for (const gear of result.gear) {
        if (typeof gear.id === "string" && typeof gear.name === "string") {
          next.set(gear.id, gear.name);
        }
      }
      let changed = next.size !== this.gearNames.size;
      if (!changed) {
        for (const [id, name] of next) {
          if (this.gearNames.get(id) !== name) {
            changed = true;
            break;
          }
        }
      }
      this.gearNames = next;
      return changed;
    } catch {
      return false;
    }
  }

  // Refresh used on window focus: cheap no-op while a load is running or
  // right after a successful refresh.
  refreshIfStale(maxAgeMs = 3000): void {
    if (this.disposed || this.loading) return;
    if (this.lastUpdatedMs !== null && Date.now() - this.lastUpdatedMs < maxAgeMs) return;
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (this.disposed) return;
    const bridge = localHistoryBridge();
    if (!bridge) {
      this.loading = false;
      this.state = "unavailable";
      this.renderState();
      return;
    }
    const seq = ++this.loadSeq;
    this.loading = true;
    if (!this.loaded) {
      this.state = "loading";
      this.renderState();
    } else {
      this.renderToolbar();
    }
    const [result] = await Promise.all([loadHistoryData(bridge), this.refreshGearNames()]);
    if (this.disposed || seq !== this.loadSeq) return;
    this.loading = false;
    if (!result.ok) {
      if (this.loaded) {
        this.refreshError = result.error.message;
        this.state = "ready";
        this.renderState();
        this.renderRefreshError();
        this.renderToolbar();
      } else {
        this.loadError = result.error.message;
        this.state = "error";
        this.renderState();
      }
      return;
    }
    this.loaded = true;
    this.state = "ready";
    // Refresh relative sync times on every successful reload.
    this.renderSyncStrip();
    this.activities = result.activities;
    this.total = result.total;
    this.truncated = result.truncated;
    this.stats = result.stats;
    this.refreshError = null;
    this.loadError = null;
    this.lastUpdatedMs = Date.now();
    const present = new Set(this.activities.map((activity) => activity.id));
    for (const id of [...this.expanded]) if (!present.has(id)) this.expanded.delete(id);
    this.renderState();
    this.renderAll();
  }

  // ---- State / chrome --------------------------------------------------------

  private renderState(): void {
    const visible: HistoryState = this.state === "idle" ? "loading" : this.state;
    this.loadingEl.hidden = visible !== "loading";
    this.unavailableEl.hidden = visible !== "unavailable";
    this.errorEl.hidden = visible !== "error";
    this.contentEl.hidden = visible !== "ready";
    this.toolbarEl.hidden = visible !== "ready";
    if (visible === "error") {
      this.errorMessageEl.textContent =
        this.loadError && this.loadError.trim().length > 0
          ? this.loadError
          : "Local ride history could not be read. Your rides are still on this computer.";
    }
    this.renderToolbar();
  }

  private renderToolbar(): void {
    this.refreshBtn.disabled = this.loading;
    this.refreshBtn.classList.toggle("is-loading", this.loading);
    this.refreshBtn.setAttribute("aria-busy", String(this.loading));
    if (this.loading) {
      this.updatedEl.textContent = this.loaded ? "Refreshing…" : "";
    } else if (this.state === "ready") {
      this.updatedEl.textContent = formatUpdatedLabel(this.lastUpdatedMs);
    } else {
      this.updatedEl.textContent = "";
    }
  }

  private renderRefreshError(): void {
    if (this.refreshError && this.activities.length > 0) {
      this.refreshErrorEl.hidden = false;
      this.refreshErrorEl.textContent = `Couldn't refresh ride history — showing the last loaded rides. ${this.refreshError}`;
    } else {
      this.refreshErrorEl.hidden = true;
      this.refreshErrorEl.textContent = "";
    }
  }

  private renderAll(): void {
    const hasRides = this.activities.length > 0;
    this.emptyEl.hidden = hasRides;
    this.filledEl.hidden = !hasRides;
    this.renderRefreshError();
    if (!hasRides) {
      // Clear stale ride/chart DOM so switching accounts (or deleting rides)
      // never leaves the previous scope's rides hidden inside the empty state.
      this.expanded.clear();
      this.rideListEl.replaceChildren();
      this.moreBtn.hidden = true;
      this.chartSlotEl.replaceChildren();
      this.series = null;
      this.chartRenderedWidth = -1;
      return;
    }
    this.renderProgress();
    this.renderRides();
  }

  // ---- Progress --------------------------------------------------------------

  private setPeriod(period: HistoryPeriod): void {
    if (period === this.period) return;
    this.period = period;
    for (const btn of this.periodButtons) {
      const active = btn.dataset.period === period;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    if (this.state === "ready" && this.activities.length > 0) this.renderProgress();
  }

  private renderProgress(): void {
    const nowMs = Date.now();
    const info = historyPeriodInfo(this.period);
    this.periodCaptionEl.textContent = info.caption;

    const summary = historySummary(this.activities, this.period, nowMs, this.stats);
    const values: Record<SummaryKey, string> = {
      rides: String(summary.rideCount),
      distance: formatDistance(summary.distanceM, this.units, 1),
      time: formatTotalDuration(summary.durationS),
      elevation: formatElevationGain(summary.elevationGainM, this.units, 0),
      power: formatPower(summary.avgPowerW),
    };
    for (const tile of SUMMARY_TILES) {
      const target = this.summaryValues.get(tile.key);
      if (!target) continue;
      const value = values[tile.key];
      target.value.textContent = value;
      target.value.classList.toggle("is-empty", value === EMPTY_VALUE);
      target.value.setAttribute("title", value);
    }
    this.summaryLiveEl.textContent = historySummaryText(summary, this.period, this.units);

    const series = buildHistoryChart(this.activities, this.period, nowMs, this.units);
    this.series = series;
    this.chartTitleEl.textContent = series.title;
    this.chartSubtitleEl.textContent = series.subtitle;
    this.renderChart();
  }

  // Re-render synchronously inside the observer callback: rebuilding the SVG
  // is cheap, the slot's own width does not change, and this keeps the chart's
  // viewBox matched to its pixel width even when timers are throttled.
  private onChartResize = (): void => {
    if (this.disposed || !this.series) return;
    const width = this.chartSlotEl.clientWidth;
    if (width <= 0) return;
    if (Math.abs(width - this.chartRenderedWidth) < 2) return;
    this.renderChart();
  };

  private renderChart(): void {
    const series = this.series;
    if (!series) return;
    if (this.state !== "ready" || this.filledEl.hidden) return;
    const width = this.chartSlotEl.clientWidth;
    if (width <= 0) {
      // Hidden panel (display:none): wait for onShown / ResizeObserver.
      this.chartRenderedWidth = -1;
      return;
    }
    const geometry = renderHistoryChart(this.chartSlotEl, series, this.units, width);
    this.chartRenderedWidth = width;
    if (geometry?.peak) {
      this.chartPeakEl.hidden = false;
      this.chartPeakEl.textContent = `Peak · ${formatDistance(
        geometry.peak.bucket.distanceM,
        this.units,
        1,
      )} · ${geometry.peak.bucket.rangeLabel}`;
    } else {
      this.chartPeakEl.hidden = true;
      this.chartPeakEl.textContent = "";
    }
  }

  // ---- Ride list -------------------------------------------------------------

  private renderRides(): void {
    const nowMs = Date.now();
    const sorted = sortActivitiesNewestFirst(this.activities);
    const visible = sorted.slice(0, this.visibleCount);
    const fragment = document.createDocumentFragment();
    for (const activity of visible) fragment.appendChild(this.buildRideItem(activity, nowMs));
    this.rideListEl.replaceChildren(fragment);

    const remaining = sorted.length - visible.length;
    this.moreBtn.hidden = remaining <= 0;
    this.moreBtn.textContent = `Show ${Math.min(RIDES_PAGE_SIZE, remaining)} more ${
      Math.min(RIDES_PAGE_SIZE, remaining) === 1 ? "ride" : "rides"
    }`;

    const loadedCount = sorted.length;
    const loadedLabel = loadedCount.toLocaleString("en-US");
    if (this.truncated) {
      this.ridesSubEl.textContent = `Showing the newest ${loadedLabel} of ${this.total.toLocaleString(
        "en-US",
      )} rides`;
    } else {
      this.ridesSubEl.textContent = `${loadedLabel} ${
        loadedCount === 1 ? "ride" : "rides"
      } · newest first`;
    }
  }

  private buildRideItem(activity: LocalActivity, nowMs: number): HTMLLIElement {
    const expanded = this.expanded.has(activity.id);
    const kind = rideKind(activity);
    const detailId = `locker-ride-detail-${activity.id}`;

    const item = document.createElement("li");
    item.className = `ride-item${expanded ? " expanded" : ""}`;
    item.dataset.rideId = activity.id;
    item.dataset.kind = kind;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "ride-toggle";
    toggle.dataset.rideToggle = "true";
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-controls", detailId);

    const badge = document.createElement("span");
    badge.className = `ride-badge ride-badge--${kind}`;
    badge.textContent = rideKindLabel(activity);

    const titleWrap = document.createElement("span");
    titleWrap.className = "ride-title-wrap";
    const title = document.createElement("span");
    title.className = "ride-title";
    title.textContent = rideTitle(activity);
    const date = document.createElement("span");
    date.className = "ride-date";
    date.textContent = formatRideDateTime(Date.parse(activity.startedAt), nowMs);
    titleWrap.append(title, date);

    const chevron = document.createElement("span");
    chevron.className = "ride-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.textContent = "▾";

    toggle.append(badge, titleWrap, chevron);

    const metrics = document.createElement("div");
    metrics.className = "ride-metrics";
    metrics.dataset.rideMetrics = "true";
    for (const metric of rideMetrics(activity, this.units)) {
      const cell = document.createElement("span");
      cell.className = `ride-metric${metric.empty ? " is-empty" : ""}`;
      const label = document.createElement("span");
      label.className = "ride-metric-label";
      label.textContent = metric.label;
      const value = document.createElement("span");
      value.className = "ride-metric-value";
      value.textContent = metric.value;
      cell.append(label, value);
      metrics.appendChild(cell);
    }

    const detail = this.buildRideDetail(activity, detailId, expanded);
    item.append(toggle, metrics, detail);
    return item;
  }

  private buildRideDetail(
    activity: LocalActivity,
    detailId: string,
    expanded: boolean,
  ): HTMLElement {
    const detail = document.createElement("div");
    detail.className = "ride-detail";
    detail.id = detailId;
    detail.hidden = !expanded;

    const gearName = activity.gearId !== null ? this.gearNames.get(activity.gearId) ?? null : null;
    const model = rideDetail(activity, this.units, gearName);

    const stats = document.createElement("dl");
    stats.className = "ride-detail-stats";
    for (const metric of model.stats) {
      const cell = document.createElement("div");
      cell.className = `detail-stat${metric.empty ? " is-empty" : ""}`;
      const label = document.createElement("dt");
      label.className = "detail-stat-label";
      label.textContent = metric.label;
      const value = document.createElement("dd");
      value.className = "detail-stat-value";
      value.textContent = metric.value;
      cell.append(label, value);
      stats.appendChild(cell);
    }

    const provenance = document.createElement("dl");
    provenance.className = "ride-provenance";
    for (const row of model.provenance) {
      const wrap = document.createElement("div");
      wrap.className = "prov-row";
      const label = document.createElement("dt");
      label.className = "prov-label";
      label.textContent = row.label;
      const value = document.createElement("dd");
      value.className = `prov-value${row.mono ? " is-mono" : ""}`;
      value.textContent = row.value;
      wrap.append(label, value);
      provenance.appendChild(wrap);
    }

    // Future edit / delete / visibility actions belong in this expanded panel.
    const stravaBlock = this.buildStravaDetail(activity);
    detail.append(stats, provenance);
    if (stravaBlock) detail.append(stravaBlock);
    return detail;
  }

  private buildStravaDetail(activity: LocalActivity): HTMLElement | null {
    if (!this.stravaBridge) return null;
    const state = this.stravaState;
    if (!state || state.status !== "signed_in" || !state.configured) return null;
    const upload = state.uploads.find((entry) => entry.activityId === activity.id) ?? null;
    const wrap = document.createElement("div");
    wrap.className = "ride-strava";
    wrap.dataset.stravaFor = activity.id;
    const row = document.createElement("dl");
    row.className = "ride-provenance ride-strava-row";
    const line = document.createElement("div");
    line.className = "prov-row";
    const label = document.createElement("dt");
    label.className = "prov-label";
    label.textContent = "Strava";
    const valueWrap = document.createElement("dd");
    valueWrap.className = "prov-value ride-strava-value";
    const status = document.createElement("span");
    status.className = "ride-strava-status";
    status.dataset.stravaTone = state.connected
      ? stravaUploadTone(upload)
      : upload
        ? stravaUploadTone(upload)
        : "local";
    status.textContent = state.connected
      ? stravaUploadStatusLabel(upload, Date.now())
      : upload
        ? stravaUploadStatusLabel(upload, Date.now())
        : "Not connected · connect in Account";
    valueWrap.append(status);

    const busy = this.stravaActionId === activity.id;
    const canUpload = state.connected && upload?.status !== "uploaded" && upload?.status !== "pending";
    if (canUpload) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "locker-btn ride-strava-btn";
      button.dataset.stravaAction = upload?.status === "failed" ? "retry" : "upload";
      button.dataset.activityId = activity.id;
      button.disabled = busy;
      button.setAttribute("aria-busy", String(busy));
      button.textContent = busy
        ? "Uploading…"
        : upload?.status === "failed"
          ? "Retry upload"
          : "Upload to Strava";
      valueWrap.append(button);
    }
    line.append(label, valueWrap);
    row.append(line);
    wrap.append(row);
    if (this.stravaActionError?.activityId === activity.id) {
      const error = document.createElement("p");
      error.className = "locker-error ride-strava-error";
      error.setAttribute("role", "alert");
      error.textContent = this.stravaActionError.message;
      wrap.append(error);
    }
    return wrap;
  }

  private onStravaActionClick = (ev: MouseEvent): void => {
    const target = ev.target as HTMLElement | null;
    const button = target?.closest<HTMLButtonElement>("[data-strava-action]");
    if (!button) return;
    ev.stopPropagation();
    const activityId = button.dataset.activityId;
    const action = button.dataset.stravaAction;
    if (!activityId || (action !== "upload" && action !== "retry")) return;
    void this.runStravaAction(activityId, action === "retry");
  };

  private async runStravaAction(activityId: string, retry: boolean): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge || this.stravaActionId !== null) return;
    this.stravaActionId = activityId;
    this.stravaActionError = null;
    this.renderRides();
    try {
      const result = retry ? await bridge.retry(activityId) : await bridge.upload(activityId);
      if (this.disposed) return;
      if (result && typeof result === "object" && "ok" in result) {
        if (result.state) this.stravaState = result.state;
        if (!result.ok) {
          this.stravaActionError = { activityId, message: result.error.message };
        } else if (result.upload?.status === "failed") {
          this.stravaActionError = {
            activityId,
            message: result.message ?? "Couldn't upload to Strava right now. Try again.",
          };
        }
      } else {
        this.stravaActionError = {
          activityId,
          message: "Couldn't upload to Strava right now. Try again.",
        };
      }
    } catch {
      if (!this.disposed) {
        this.stravaActionError = {
          activityId,
          message: "Couldn't upload to Strava right now. Try again.",
        };
      }
    } finally {
      if (!this.disposed) {
        this.stravaActionId = null;
        if (this.state === "ready" && this.activities.length > 0) this.renderRides();
      }
    }
  }

  private onRideListClick = (ev: MouseEvent): void => {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (!target.closest("[data-ride-toggle]") && !target.closest("[data-ride-metrics]")) return;
    const item = target.closest<HTMLElement>(".ride-item");
    const id = item?.dataset.rideId;
    if (!item || !id) return;
    this.toggleRide(item, id);
  };

  private toggleRide(item: HTMLElement, id: string): void {
    const expand = !this.expanded.has(id);
    if (expand) this.expanded.add(id);
    else this.expanded.delete(id);
    item.classList.toggle("expanded", expand);
    const toggle = item.querySelector<HTMLButtonElement>("[data-ride-toggle]");
    toggle?.setAttribute("aria-expanded", String(expand));
    const detail = item.querySelector<HTMLElement>(".ride-detail");
    if (detail) detail.hidden = !expand;
  }
}
