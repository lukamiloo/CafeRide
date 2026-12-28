// Friends-only leaderboard view: metric (distance / time / elevation / load /
// rides) and period (weekly / monthly / all-time) selectors backed by the
// main-process `friend_leaderboard` RPC, with stale-while-revalidate cache,
// unit-aware values, empty/loading/error states and privacy/opt-out notice.
// Server-side RPC rules decide who appears; cached data is account-scoped.
import type {
  AuthState,
  CaferideAuthBridge,
} from "../../../../desktop/electron/auth-contract";
import type {
  CaferideSocialBridge,
  LeaderboardMetric,
  LeaderboardPeriod,
  LeaderboardSnapshot,
} from "../../../../desktop/electron/social-contract";
import { localAuthBridge } from "../../app/auth-bridge";
import {
  loadPreferences,
  onPreferencesChange,
  type Units,
  type UserPreferences,
} from "../../app/preferences";
import { localSocialBridge } from "../../app/social-bridge";
import {
  FRIENDS_SIGNED_OUT_COPY,
  FRIENDS_UNAVAILABLE_DISABLED,
  FRIENDS_UNAVAILABLE_NO_BRIDGE,
  FRIENDS_UNAVAILABLE_NOT_CONFIGURED,
  LEADERBOARD_METRIC_OPTIONS,
  LEADERBOARD_PERIOD_OPTIONS,
  emptyLeaderboardCopy,
  formatLeaderboardValue,
  friendHandle,
  friendInitials,
  leaderboardInput,
  leaderboardMetricLabel,
  leaderboardPeriodLabel,
  leaderboardPrivacyNotice,
  leaderboardRankLabel,
  socialErrorMessage,
  socialUpdatedLabel,
} from "./model";

type LeaderboardViewState = "loading" | "unavailable" | "signed_out" | "error" | "ready";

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

function metricButtonsHtml(): string {
  return LEADERBOARD_METRIC_OPTIONS.map(
    (option) => `
      <button type="button" data-leaderboard-metric="${option.id}" aria-pressed="false"
        title="${option.label}">${option.shortLabel}</button>`,
  ).join("");
}

function periodButtonsHtml(): string {
  return LEADERBOARD_PERIOD_OPTIONS.map(
    (option) => `
      <button type="button" data-leaderboard-period="${option.id}" aria-pressed="false">${option.label}</button>`,
  ).join("");
}

function make(tag: string, className: string | null, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class LeaderboardView {
  readonly el: HTMLElement;

  private readonly bridge: CaferideSocialBridge | null;
  private readonly authBridge: CaferideAuthBridge | null;
  private readonly panels: Record<LeaderboardViewState, HTMLElement>;
  private readonly unavailableCopyEl: HTMLElement;
  private readonly errorMessageEl: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly metricButtons: HTMLButtonElement[];
  private readonly periodButtons: HTMLButtonElement[];
  private readonly refreshBtn: HTMLButtonElement;
  private readonly updatedEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly noticeEl: HTMLElement;
  private readonly noticeTextEl: HTMLElement;
  private readonly loadingEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly emptyTitleEl: HTMLElement;
  private readonly emptyBodyEl: HTMLElement;
  private readonly listEl: HTMLOListElement;

  private state: LeaderboardViewState = "loading";
  private authState: AuthState | null = null;
  private signedInUserId: string | null = null;
  private metric: LeaderboardMetric = "distance_m";
  private period: LeaderboardPeriod = "weekly";
  private leaderboard: LeaderboardSnapshot | null = null;
  private loading = false;
  private refreshing = false;
  private error: string | null = null;
  private initialError: string | null = null;
  private active = false;
  private prefs: UserPreferences = loadPreferences();
  private units: Units = this.prefs.units;
  private sessionToken = 0;
  private loadSeq = 0;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor(private readonly onOpenPrivacy?: () => void, private readonly onOpenFriends?: () => void) {
    this.el = document.createElement("div");
    this.el.className = "friends-view leaderboard-view";
    this.el.dataset.leaderboardView = "loading";
    this.el.innerHTML = `
      <div class="friends-state" data-leaderboard-panel="loading" role="status">
        <span class="locker-spinner" aria-hidden="true"></span>
        <p>Loading leaderboard…</p>
      </div>

      <div class="friends-state" data-leaderboard-panel="unavailable" hidden>
        <span class="locker-state-art" aria-hidden="true">${DESKTOP_ICON}</span>
        <h2>Friends leaderboards live in the desktop app</h2>
        <p data-leaderboard-unavailable-copy>${FRIENDS_UNAVAILABLE_NO_BRIDGE}</p>
      </div>

      <div class="locker-state friends-state friends-signed-out" data-leaderboard-panel="signed_out" hidden>
        <h2>Sign in to see friends leaderboards</h2>
        <p>${FRIENDS_SIGNED_OUT_COPY}</p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-screen="bike-locker">Open Bike Locker</button>
        </div>
        <p class="friends-hint">Go to Bike Locker → Account to sign in or create an account.</p>
      </div>

      <div class="locker-state friends-state friends-error" data-leaderboard-panel="error" hidden>
        <span class="locker-state-badge is-error" aria-hidden="true">!</span>
        <h2>Couldn't load the leaderboard</h2>
        <p data-leaderboard-error-message></p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-leaderboard-action="retry">Try again</button>
        </div>
      </div>

      <div class="leaderboard-content" data-leaderboard-panel="ready" hidden>
        <div class="locker-card leaderboard-card">
          <header class="locker-card-head">
            <h2>Friends leaderboard</h2>
            <p>Friends only. Riders appear here only when you're accepted friends, their profile isn't private, they haven't opted out of leaderboards, and you can see their rides. Weeks start Monday 00:00 UTC; months start on the 1st 00:00 UTC.</p>
          </header>

          <div class="leaderboard-notice" data-leaderboard-privacy hidden>
            <p data-leaderboard-privacy-text></p>
            <button class="locker-btn" type="button" data-leaderboard-action="open-privacy">Review privacy</button>
          </div>

          <div class="leaderboard-controls">
            <div class="leaderboard-control">
              <span id="leaderboard-metric-label" class="leaderboard-control-label">Metric</span>
              <div class="locker-seg leaderboard-metrics" role="group"
                aria-labelledby="leaderboard-metric-label" data-leaderboard-metrics>
                ${metricButtonsHtml()}
              </div>
            </div>
            <div class="leaderboard-control">
              <span id="leaderboard-period-label" class="leaderboard-control-label">Period</span>
              <div class="locker-seg leaderboard-periods" role="group"
                aria-labelledby="leaderboard-period-label" data-leaderboard-periods>
                ${periodButtonsHtml()}
              </div>
            </div>
            <button class="locker-btn leaderboard-refresh" type="button" data-leaderboard-action="refresh">Refresh</button>
          </div>

          <div class="leaderboard-toolbar">
            <p class="friends-updated" data-leaderboard-updated role="status" aria-live="polite"></p>
          </div>
          <p class="error-banner friends-banner" data-leaderboard-banner role="alert" hidden></p>

          <div class="leaderboard-loading" data-leaderboard-loading hidden role="status">
            <span class="locker-spinner" aria-hidden="true"></span>
            <p>Refreshing leaderboard…</p>
          </div>

          <div class="leaderboard-empty" data-leaderboard-empty hidden>
            <h3 data-leaderboard-empty-title>No one on this leaderboard yet</h3>
            <p data-leaderboard-empty-body></p>
            <div class="locker-state-actions">
              <button class="locker-btn" type="button" data-leaderboard-action="open-privacy">Review privacy</button>
              <button class="locker-btn" type="button" data-leaderboard-action="open-friends">Open Friends</button>
            </div>
          </div>

          <ol class="leaderboard-list" data-leaderboard-list></ol>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.panels = {
      loading: q('[data-leaderboard-panel="loading"]'),
      unavailable: q('[data-leaderboard-panel="unavailable"]'),
      signed_out: q('[data-leaderboard-panel="signed_out"]'),
      error: q('[data-leaderboard-panel="error"]'),
      ready: q('[data-leaderboard-panel="ready"]'),
    };
    this.unavailableCopyEl = q("[data-leaderboard-unavailable-copy]");
    this.errorMessageEl = q("[data-leaderboard-error-message]");
    this.contentEl = q('[data-leaderboard-panel="ready"]');
    this.metricButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-leaderboard-metric]")];
    this.periodButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-leaderboard-period]")];
    this.refreshBtn = q<HTMLButtonElement>('[data-leaderboard-action="refresh"]');
    this.updatedEl = q("[data-leaderboard-updated]");
    this.bannerEl = q("[data-leaderboard-banner]");
    this.noticeEl = q("[data-leaderboard-privacy]");
    this.noticeTextEl = q("[data-leaderboard-privacy-text]");
    this.loadingEl = q("[data-leaderboard-loading]");
    this.emptyEl = q("[data-leaderboard-empty]");
    this.emptyTitleEl = q("[data-leaderboard-empty-title]");
    this.emptyBodyEl = q("[data-leaderboard-empty-body]");
    this.listEl = q<HTMLOListElement>("[data-leaderboard-list]");

    const onClick = (ev: MouseEvent): void => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button");
      if (!target || target.disabled) return;
      const metric = target.dataset.leaderboardMetric;
      if (metric && (LEADERBOARD_METRIC_OPTIONS.some((option) => option.id === metric))) {
        this.setMetric(metric as LeaderboardMetric);
        return;
      }
      const period = target.dataset.leaderboardPeriod;
      if (period && (LEADERBOARD_PERIOD_OPTIONS.some((option) => option.id === period))) {
        this.setPeriod(period as LeaderboardPeriod);
        return;
      }
      const action = target.dataset.leaderboardAction;
      if (action === "refresh") void this.loadSelection();
      else if (action === "retry") {
        if (this.authState?.status === "signed_in") {
          this.state = "loading";
          this.render();
          void this.loadSelection();
        } else {
          void this.retryAuth();
        }
      } else if (action === "open-privacy") this.onOpenPrivacy?.();
      else if (action === "open-friends") this.onOpenFriends?.();
    };
    this.el.addEventListener("click", onClick);
    this.disposers.push(() => this.el.removeEventListener("click", onClick));

    this.disposers.push(
      onPreferencesChange((prefs) => {
        const unitsChanged = prefs.units !== this.units;
        const privacyChanged =
          prefs.visibility !== this.prefs.visibility ||
          prefs.leaderboardOptOut !== this.prefs.leaderboardOptOut;
        this.prefs = prefs;
        this.units = prefs.units;
        if (unitsChanged || privacyChanged) this.render();
      }),
    );

    this.bridge = localSocialBridge();
    this.authBridge = localAuthBridge();

    if (!this.bridge || !this.authBridge) {
      this.state = "unavailable";
      this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_NO_BRIDGE;
      this.render();
      return;
    }

    try {
      const off = this.authBridge.onChange((state) => {
        if (!this.disposed) this.handleAuthState(state);
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Fall back to the one-shot read below.
    }
    try {
      const off = this.bridge.onChange((event) => {
        if (this.disposed) return;
        if (!event.leaderboardInvalidated) return;
        // Friend graph/privacy changed: drop stale rows immediately (even while
        // this tab is hidden) so the next show/refresh never flashes old data.
        this.leaderboard = null;
        this.error = null;
        if (this.active && this.authState?.status === "signed_in") {
          void this.loadSelection();
        }
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Ignore a malformed bridge subscription.
    }

    this.state = "loading";
    this.render();
    try {
      void Promise.resolve(this.authBridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          if (this.disposed) return;
          this.state = "unavailable";
          this.unavailableCopyEl.textContent =
            "Cloud accounts aren't reachable right now. Try again from Bike Locker → Account.";
          this.render();
        });
    } catch {
      this.state = "unavailable";
      this.unavailableCopyEl.textContent =
        "Cloud accounts aren't reachable right now. Try again from Bike Locker → Account.";
      this.render();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionToken += 1;
    this.loadSeq += 1;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  onShow(): void {
    this.active = true;
    if (this.disposed) return;
    if (this.authState?.status === "signed_in" && this.state !== "loading") {
      void this.loadSelection();
    } else if (this.authState?.status === "signed_in" && this.bridge) {
      void this.loadSelection();
    }
  }

  onHide(): void {
    this.active = false;
  }

  private async retryAuth(): Promise<void> {
    try {
      const state = await Promise.resolve(this.authBridge?.getState());
      if (!this.disposed && state) this.handleAuthState(state);
    } catch {
      // Keep the current state.
    }
  }

  private handleAuthState(state: AuthState | null): void {
    if (this.disposed || !state || typeof state !== "object") return;
    this.authState = state;
    if (state.status === "unavailable" || !state.configured) {
      this.sessionToken += 1;
      this.loadSeq += 1;
      this.signedInUserId = null;
      this.leaderboard = null;
      this.loading = false;
      this.refreshing = false;
      this.state = "unavailable";
      this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_NOT_CONFIGURED;
      this.render();
      return;
    }
    if (state.status !== "signed_in") {
      this.sessionToken += 1;
      this.loadSeq += 1;
      this.signedInUserId = null;
      this.leaderboard = null;
      this.loading = false;
      this.refreshing = false;
      this.error = null;
      this.initialError = null;
      this.state = "signed_out";
      this.render();
      return;
    }
    const userId = state.user?.id ?? null;
    if (this.signedInUserId === userId && userId !== null && this.state !== "loading") {
      return;
    }
    this.sessionToken += 1;
    this.loadSeq += 1;
    this.signedInUserId = userId;
    this.leaderboard = null;
    this.loading = false;
    this.refreshing = false;
    this.error = null;
    this.initialError = null;
    this.state = "loading";
    this.render();
    if (this.active && this.bridge) void this.loadSelection();
    else if (this.active && this.authState?.status === "signed_in") void this.loadSelection();
  }

  private setMetric(metric: LeaderboardMetric): void {
    if (metric === this.metric) return;
    this.metric = metric;
    this.leaderboard = null;
    this.error = null;
    this.render();
    if (this.authState?.status === "signed_in") void this.loadSelection();
  }

  private setPeriod(period: LeaderboardPeriod): void {
    if (period === this.period) return;
    this.period = period;
    this.leaderboard = null;
    this.error = null;
    this.render();
    if (this.authState?.status === "signed_in") void this.loadSelection();
  }

  private async loadSelection(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    if (this.authState?.status !== "signed_in") return;
    const token = this.sessionToken;
    const seq = ++this.loadSeq;
    const input = leaderboardInput(this.metric, this.period);
    // Stale-while-revalidate: keep already-shown rows visible while refreshing
    // the same selection; selection/account changes clear `leaderboard` first.
    this.loading = this.leaderboard === null;
    this.refreshing = true;
    this.error = null;
    this.initialError = null;
    this.state = "ready";
    this.render();
    try {
      const cached = await Promise.resolve(bridge.getLeaderboard(input));
      if (this.disposed || token !== this.sessionToken || seq !== this.loadSeq) return;
      if (cached.ok && cached.leaderboard.fetchedAt !== null) {
        this.leaderboard = cached.leaderboard;
        this.loading = false;
        this.render();
      } else if (!cached.ok && cached.error.code === "disabled") {
        this.loading = false;
        this.refreshing = false;
        this.leaderboard = null;
        this.state = "unavailable";
        this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_DISABLED;
        this.render();
        return;
      } else if (!cached.ok && cached.error.code === "not_signed_in") {
        this.loading = false;
        this.refreshing = false;
        this.state = "signed_out";
        this.render();
        return;
      }
      const fresh = await Promise.resolve(bridge.refreshLeaderboard(input));
      if (this.disposed || token !== this.sessionToken || seq !== this.loadSeq) return;
      this.refreshing = false;
      this.loading = false;
      if (fresh.ok) {
        this.leaderboard = fresh.leaderboard;
        this.error = null;
        this.state = "ready";
      } else {
        const message = socialErrorMessage(fresh.error, "Couldn't refresh the leaderboard. Try again.");
        if (fresh.error.code === "disabled") {
          this.state = "unavailable";
          this.leaderboard = null;
          this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_DISABLED;
        } else if (fresh.error.code === "not_signed_in") {
          this.state = "signed_out";
          this.leaderboard = null;
        } else if (this.leaderboard && this.leaderboard.fetchedAt !== null) {
          this.error = message;
          this.state = "ready";
        } else {
          this.initialError = message;
          this.state = "error";
        }
      }
      this.render();
    } catch {
      if (this.disposed || token !== this.sessionToken || seq !== this.loadSeq) return;
      this.refreshing = false;
      this.loading = false;
      if (this.leaderboard && this.leaderboard.fetchedAt !== null) {
        this.error = "Couldn't refresh the leaderboard. Try again.";
        this.state = "ready";
      } else {
        this.initialError = "Couldn't load the leaderboard. Try again.";
        this.state = "error";
      }
      this.render();
    }
  }

  // ---- Rendering -------------------------------------------------------------

  private render(): void {
    if (this.disposed) return;
    this.el.dataset.leaderboardView = this.state;
    for (const key of Object.keys(this.panels) as LeaderboardViewState[]) {
      this.panels[key].hidden = key !== this.state;
    }
    if (this.state !== "ready") {
      // Clear hidden DOM on sign-out/account switch/error so a previous
      // account's rows or privacy notice never linger in the page.
      this.listEl.replaceChildren();
      this.listEl.hidden = true;
      this.emptyEl.hidden = true;
      this.loadingEl.hidden = true;
      this.noticeEl.hidden = true;
      this.bannerEl.hidden = true;
      this.updatedEl.textContent = "";
    }
    if (this.state === "error") {
      this.errorMessageEl.textContent =
        this.initialError ?? this.error ?? "Couldn't load the leaderboard. Try again.";
      return;
    }
    if (this.state !== "ready") return;

    for (const button of this.metricButtons) {
      const active = button.dataset.leaderboardMetric === this.metric;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    for (const button of this.periodButtons) {
      const active = button.dataset.leaderboardPeriod === this.period;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    this.contentEl.setAttribute("aria-busy", String(this.refreshing));
    this.refreshBtn.disabled = this.refreshing;
    this.refreshBtn.setAttribute("aria-busy", String(this.refreshing));
    this.refreshBtn.textContent = this.refreshing ? "Refreshing…" : "Refresh";

    const notice = leaderboardPrivacyNotice({
      visibility: this.prefs.visibility,
      leaderboardOptOut: this.prefs.leaderboardOptOut,
    });
    this.noticeEl.hidden = notice === null;
    this.noticeTextEl.textContent = notice ?? "";

    const updated = socialUpdatedLabel(this.leaderboard?.fetchedAt ?? null, Date.now());
    this.updatedEl.textContent = this.refreshing
      ? "Refreshing…"
      : updated || "Not loaded yet";

    this.bannerEl.hidden = this.error === null;
    this.bannerEl.textContent = this.error ?? "";

    const snapshot = this.leaderboard;
    const showLoading = this.loading && snapshot === null;
    this.loadingEl.hidden = !showLoading;
    const rows = snapshot?.rows ?? [];
    const showEmpty = !showLoading && snapshot !== null && rows.length === 0;
    this.emptyEl.hidden = !showEmpty;
    if (showEmpty) {
      const copy = emptyLeaderboardCopy({
        visibility: this.prefs.visibility,
        leaderboardOptOut: this.prefs.leaderboardOptOut,
      });
      this.emptyTitleEl.textContent = copy.title;
      this.emptyBodyEl.textContent = copy.body;
    }
    this.listEl.hidden = showLoading || rows.length === 0;
    this.listEl.setAttribute(
      "aria-label",
      `${leaderboardPeriodLabel(this.period)} ${leaderboardMetricLabel(this.metric)} friends leaderboard`,
    );
    this.renderRows(rows);
  }

  private renderRows(rows: LeaderboardSnapshot["rows"]): void {
    this.listEl.replaceChildren();
    for (const row of rows) {
      const item = make("li", `leaderboard-row${row.isSelf ? " is-self" : ""}`) as HTMLLIElement;
      item.dataset.leaderboardRow = row.userId;
      const rank = make("span", "leaderboard-rank", leaderboardRankLabel(row.rank));
      rank.setAttribute(
        "aria-label",
        row.rank === 1 ? "Rank 1" : `Rank ${row.rank}`,
      );
      const avatar = make("span", "friend-avatar leaderboard-avatar", friendInitials(row.displayName, row.handle));
      avatar.setAttribute("aria-hidden", "true");
      const info = make("div", "friend-info leaderboard-identity");
      const nameLine = make("p", "friend-name");
      nameLine.appendChild(make("span", null, row.displayName));
      if (row.isSelf) nameLine.appendChild(make("span", "leaderboard-self-badge", "You"));
      info.appendChild(nameLine);
      info.appendChild(make("p", "friend-handle", friendHandle(row.handle)));
      const value = make(
        "span",
        "leaderboard-value",
        formatLeaderboardValue(this.metric, row.value, this.units),
      );
      item.append(rank, avatar, info, value);
      this.listEl.appendChild(item);
    }
  }
}
