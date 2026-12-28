import {
  DEVICE_KIND_CADENCE,
  DEVICE_KIND_HR,
  DEVICE_KIND_TRAINER,
} from "@caferide/core";
import { MOTION_OPTIONS, THEMES, applyGraphicsPreferences } from "../app/graphics";
import {
  HUD_OPACITY_DEFAULT_PCT,
  HUD_OPACITY_MAX_PCT,
  HUD_OPACITY_MIN_PCT,
  HUD_OPACITY_STEP_PCT,
  applyHudOverlayPreferences,
} from "../app/hud-overlay";
import {
  loadPreferences,
  onPreferencesChange,
  updatePreferences,
  type HudSize,
  type UserPreferences,
} from "../app/preferences";
import {
  TRAINER_DIFFICULTY_DEFAULT_PCT,
  TRAINER_DIFFICULTY_MAX_PCT,
  TRAINER_DIFFICULTY_MIN_PCT,
  TRAINER_DIFFICULTY_STEP_PCT,
} from "../app/trainer-client";
import type { AppStore } from "../app/store";

export interface SettingsCallbacks {
  onScan(): void;
  onSelectDevice(kind: number, id: string): void;
}

interface SensorGroup {
  kind: number;
  listEl: HTMLUListElement;
  emptyEl: HTMLElement;
  scanBtn: HTMLButtonElement;
}

const SENSOR_KINDS: { kind: number; title: string; hint: string }[] = [
  {
    kind: DEVICE_KIND_TRAINER,
    title: "Trainer / power",
    hint: "Power, speed, ERG control and built-in cadence",
  },
  {
    kind: DEVICE_KIND_HR,
    title: "Heart rate",
    hint: "Heart-rate tile and pulse effects",
  },
  {
    kind: DEVICE_KIND_CADENCE,
    title: "Cadence",
    hint: "Optional — trainer cadence is used automatically while none is connected",
  },
];

type TabId = "graphics" | "ride" | "sensors";
const TAB_ORDER: TabId[] = ["graphics", "ride", "sensors"];

export class SettingsScreen {
  readonly el: HTMLElement;
  private readonly groups = new Map<number, SensorGroup>();
  private readonly tabBtns: HTMLButtonElement[] = [];
  private readonly panels: HTMLElement[] = [];

  private readonly themeButtons: HTMLButtonElement[] = [];
  private readonly densityButtons: HTMLButtonElement[];
  private readonly crtInput: HTMLInputElement;
  private readonly motionButtons: HTMLButtonElement[];
  private readonly hudSizeButtons: HTMLButtonElement[];
  private readonly hudGradientInput: HTMLInputElement;
  private readonly hudCadeInput: HTMLInputElement;
  private readonly hudNextInput: HTMLInputElement;
  private readonly hudMetricsInput: HTMLInputElement;
  private readonly hudOpacityInput: HTMLInputElement;
  private readonly hudOpacityValue: HTMLElement;
  private readonly hudAutoOpenInput: HTMLInputElement;
  private readonly hudClickThroughInput: HTMLInputElement;
  private readonly trainerDifficultyInput: HTMLInputElement;
  private readonly trainerDifficultyValue: HTMLElement;
  private readonly preventSleepInput: HTMLInputElement;

  private prefs: UserPreferences = loadPreferences();
  private activeTab: TabId = "graphics";
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor(
    private readonly store: AppStore,
    private readonly callbacks: SettingsCallbacks,
  ) {
    this.el = document.createElement("section");
    this.el.id = "screen-settings";
    this.el.className = "screen";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <span class="muted">Settings</span>
      </div>
      <div class="settings-shell">
        <nav class="settings-nav" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
          <button class="settings-tab" type="button" role="tab" id="settings-tab-graphics"
            aria-controls="settings-panel-graphics" aria-selected="true" data-tab="graphics">
            <span class="settings-tab-title">Graphics</span>
            <small>Theme &amp; display</small>
          </button>
          <button class="settings-tab" type="button" role="tab" id="settings-tab-ride"
            aria-controls="settings-panel-ride" aria-selected="false" data-tab="ride" tabindex="-1">
            <span class="settings-tab-title">Ride</span>
            <small>HUD &amp; trainer</small>
          </button>
          <button class="settings-tab" type="button" role="tab" id="settings-tab-sensors"
            aria-controls="settings-panel-sensors" aria-selected="false" data-tab="sensors" tabindex="-1">
            <span class="settings-tab-title">Sensors</span>
            <small>Trainer, heart &amp; cadence</small>
          </button>
        </nav>

        <div class="settings-panels">
          <section class="settings-panel" id="settings-panel-graphics" role="tabpanel"
            aria-labelledby="settings-tab-graphics" data-panel="graphics">
            <div class="settings-card">
              <header class="settings-card-head">
                <h2>Graphics</h2>
                <p>Theme and display options for the dashboard and pop-out HUD. Changes apply live.</p>
              </header>
              <div class="settings-row settings-row--stack">
                <div class="settings-row-label">
                  <span id="set-theme-label" class="settings-row-title">Theme</span>
                  <span>Palette used across screens, dialogs and the pop-out HUD</span>
                </div>
                <div class="theme-grid" id="set-theme" role="group" aria-labelledby="set-theme-label"></div>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <span id="set-density-label" class="settings-row-title">Interface density</span>
                  <span>Compact tightens the interface scale for smaller windows</span>
                </div>
                <div class="segmented" id="set-density" role="group"
                  aria-labelledby="set-density-label">
                  <button type="button" data-density="comfortable" aria-pressed="true">Comfortable</button>
                  <button type="button" data-density="compact" aria-pressed="false">Compact</button>
                </div>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-crt">CRT scanlines</label>
                  <span>Overlay subtle arcade scanlines on the dashboard and pop-out HUD</span>
                </div>
                <label class="switch">
                  <input id="set-crt" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <span id="set-motion-label" class="settings-row-title">Motion</span>
                  <span>System default follows your computer's reduced-motion setting; Reduce motion freezes decorative animation everywhere</span>
                </div>
                <div class="segmented" id="set-motion" role="group"
                  aria-labelledby="set-motion-label">
                  ${MOTION_OPTIONS.map(
                    (option) =>
                      `<button type="button" data-motion-option="${option.id}" title="${option.description}" aria-pressed="false">${option.label}</button>`,
                  ).join("")}
                </div>
              </div>
            </div>
          </section>

          <section class="settings-panel" id="settings-panel-ride" role="tabpanel"
            aria-labelledby="settings-tab-ride" data-panel="ride" hidden>
            <div class="settings-card">
              <header class="settings-card-head">
                <h2>Pop-out HUD</h2>
                <p>Size and what appears in the floating HUD. Changes apply live.</p>
              </header>
              <div class="settings-row">
                <div class="settings-row-label">
                  <span id="set-hud-size-label" class="settings-row-title">HUD size</span>
                  <span>Compact is the tightest strip; Large widens the HUD and enlarges targets</span>
                </div>
                <div class="segmented hud-size" id="set-hud-size" role="group"
                  aria-labelledby="set-hud-size-label">
                  <button type="button" data-hud-size="compact" aria-pressed="false">Compact</button>
                  <button type="button" data-hud-size="standard" aria-pressed="true">Standard</button>
                  <button type="button" data-hud-size="large" aria-pressed="false">Large</button>
                </div>
              </div>
              <div class="settings-row settings-row--stack">
                <div class="settings-row-label">
                  <label for="set-hud-opacity">HUD opacity</label>
                  <span id="set-hud-opacity-hint">Fade the whole floating HUD over videos; the HUD window body stays transparent and the layout does not move</span>
                </div>
                <div class="difficulty-control">
                  <input id="set-hud-opacity" type="range"
                    min="${HUD_OPACITY_MIN_PCT}" max="${HUD_OPACITY_MAX_PCT}"
                    step="${HUD_OPACITY_STEP_PCT}" value="${HUD_OPACITY_DEFAULT_PCT}"
                    aria-describedby="set-hud-opacity-hint set-hud-opacity-scale"
                    aria-valuetext="${HUD_OPACITY_DEFAULT_PCT}%" />
                  <output id="set-hud-opacity-value" for="set-hud-opacity" aria-live="polite">${HUD_OPACITY_DEFAULT_PCT}%</output>
                </div>
                <div class="difficulty-scale" id="set-hud-opacity-scale" aria-hidden="true">
                  <span>${HUD_OPACITY_MIN_PCT}% · Translucent</span>
                  <span>${HUD_OPACITY_MAX_PCT}% · Solid</span>
                </div>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-auto-open">Auto-open when a ride starts</label>
                  <span>Pop out the HUD automatically when a Free Ride or workout starts, without stealing focus. If you hide it during that ride it stays hidden until the next ride or workout</span>
                </div>
                <label class="switch">
                  <input id="set-hud-auto-open" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-click-through">Click-through overlay</label>
                  <span id="set-hud-click-through-hint">HUD ignores mouse clicks and dragging so it floats over videos. Turn this off here in Settings to regain control and use the HUD controls again</span>
                </div>
                <label class="switch">
                  <input id="set-hud-click-through" type="checkbox" aria-describedby="set-hud-click-through-hint" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-gradient">Gradient map</label>
                  <span>Show the workout interval map or trail elevation profile with your live position</span>
                </div>
                <label class="switch">
                  <input id="set-hud-gradient" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-cade">Cade live cam</label>
                  <span>Animated Cade cam beside the HUD stats (hidden during No-nonsense mode workouts)</span>
                </div>
                <label class="switch">
                  <input id="set-hud-cade" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-next">Next set</label>
                  <span>Show the upcoming interval card with its target</span>
                </div>
                <label class="switch">
                  <input id="set-hud-next" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-hud-metrics">Live metrics</label>
                  <span>Show the Power, HR, Cadence, Speed, Dist and Incline strip</span>
                </div>
                <label class="switch">
                  <input id="set-hud-metrics" type="checkbox" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
            </div>
            <div class="settings-card">
              <header class="settings-card-head">
                <h2>Trainer difficulty</h2>
                <p>Scale how strongly Free Ride trail grades resist on a smart trainer. Route grade, HUD, distance and elevation stay true to the trail. Changes apply live.</p>
              </header>
              <div class="settings-row settings-row--stack">
                <div class="settings-row-label">
                  <label for="set-trainer-difficulty">Trainer difficulty</label>
                  <span id="set-trainer-difficulty-hint">50% softens climbs and descents, 100% matches the route, 150% amplifies them. Only the grade sent to FTMS simulation mode is scaled and clamped to ±20%.</span>
                </div>
                <div class="difficulty-control">
                  <input id="set-trainer-difficulty" type="range"
                    min="${TRAINER_DIFFICULTY_MIN_PCT}" max="${TRAINER_DIFFICULTY_MAX_PCT}"
                    step="${TRAINER_DIFFICULTY_STEP_PCT}" value="${TRAINER_DIFFICULTY_DEFAULT_PCT}"
                    aria-describedby="set-trainer-difficulty-hint set-trainer-difficulty-scale"
                    aria-valuetext="${TRAINER_DIFFICULTY_DEFAULT_PCT}%" />
                  <output id="set-trainer-difficulty-value" for="set-trainer-difficulty" aria-live="polite">${TRAINER_DIFFICULTY_DEFAULT_PCT}%</output>
                </div>
                <div class="difficulty-scale" id="set-trainer-difficulty-scale" aria-hidden="true">
                  <span>50% · Soften</span>
                  <span>100% · Standard</span>
                  <span>150% · Amplify</span>
                </div>
              </div>
            </div>
            <div class="settings-card">
              <header class="settings-card-head">
                <h2>Display</h2>
                <p>Keep your screen on while you ride. Changes apply live, including mid-ride in the desktop app.</p>
              </header>
              <div class="settings-row">
                <div class="settings-row-label">
                  <label for="set-prevent-sleep">Keep display awake during rides</label>
                  <span id="set-prevent-sleep-hint">Prevents your computer's display from sleeping while a Free Ride is riding or a workout is running or paused. Released when the ride finishes, goes idle, you leave, or quit CafeRide. Desktop app only.</span>
                </div>
                <label class="switch">
                  <input id="set-prevent-sleep" type="checkbox" aria-describedby="set-prevent-sleep-hint" />
                  <span class="switch-track" aria-hidden="true"></span>
                </label>
              </div>
            </div>
          </section>

          <section class="settings-panel" id="settings-panel-sensors" role="tabpanel"
            aria-labelledby="settings-tab-sensors" data-panel="sensors" hidden>
            <div class="settings-card">
              <header class="settings-card-head">
                <h2>Sensors</h2>
                <p>Choose what feeds each stream. Scanning keeps your trainer awake.</p>
              </header>
              <div class="sensors"></div>
            </div>
          </section>

          <p class="settings-footnote">Saved automatically on this computer</p>
        </div>
      </div>
    `;

    const q = (sel: string): HTMLElement => this.el.querySelector(sel) as HTMLElement;
    this.densityButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-density]")];
    this.crtInput = q("#set-crt") as HTMLInputElement;
    this.motionButtons = [
      ...this.el.querySelectorAll<HTMLButtonElement>("[data-motion-option]"),
    ];
    this.hudSizeButtons = [
      ...this.el.querySelectorAll<HTMLButtonElement>("[data-hud-size]"),
    ];
    this.hudGradientInput = q("#set-hud-gradient") as HTMLInputElement;
    this.hudCadeInput = q("#set-hud-cade") as HTMLInputElement;
    this.hudNextInput = q("#set-hud-next") as HTMLInputElement;
    this.hudMetricsInput = q("#set-hud-metrics") as HTMLInputElement;
    this.hudOpacityInput = q("#set-hud-opacity") as HTMLInputElement;
    this.hudOpacityValue = q("#set-hud-opacity-value") as HTMLElement;
    this.hudAutoOpenInput = q("#set-hud-auto-open") as HTMLInputElement;
    this.hudClickThroughInput = q("#set-hud-click-through") as HTMLInputElement;
    this.trainerDifficultyInput = q("#set-trainer-difficulty") as HTMLInputElement;
    this.trainerDifficultyValue = q("#set-trainer-difficulty-value") as HTMLElement;
    this.preventSleepInput = q("#set-prevent-sleep") as HTMLInputElement;

    this.buildThemeOptions(q("#set-theme"));
    this.buildTabs();
    this.setTab(this.activeTab);
    this.buildGroups(q(".sensors"));
    this.bindPreferences();
    applyGraphicsPreferences(this.prefs);
    applyHudOverlayPreferences(this.prefs);

    this.disposers.push(
      store.watch(["connected", "devices"], () => this.renderSensors()),
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        applyGraphicsPreferences(prefs);
        applyHudOverlayPreferences(prefs);
        this.syncFromPrefs();
      }),
    );
    this.syncFromPrefs();
    this.renderSensors();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  // ---- Tabs -----------------------------------------------------------------

  private buildTabs(): void {
    for (const btn of this.el.querySelectorAll<HTMLButtonElement>(".settings-tab")) {
      this.tabBtns.push(btn);
      const onTabClick = (): void => this.setTab(btn.dataset.tab as TabId);
      btn.addEventListener("click", onTabClick);
      this.disposers.push(() => btn.removeEventListener("click", onTabClick));
    }
    for (const tab of TAB_ORDER) {
      this.panels.push(this.el.querySelector(`[data-panel="${tab}"]`) as HTMLElement);
    }
    const nav = this.el.querySelector(".settings-nav") as HTMLElement;
    const onNavKeydown = (ev: KeyboardEvent): void => {
      const idx = TAB_ORDER.indexOf(this.activeTab);
      let next = idx;
      if (ev.key === "ArrowDown" || ev.key === "ArrowRight") next = (idx + 1) % TAB_ORDER.length;
      else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") {
        next = (idx - 1 + TAB_ORDER.length) % TAB_ORDER.length;
      } else if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = TAB_ORDER.length - 1;
      else return;
      ev.preventDefault();
      this.setTab(TAB_ORDER[next]);
      this.tabBtns[next]?.focus();
    };
    nav.addEventListener("keydown", onNavKeydown);
    this.disposers.push(() => nav.removeEventListener("keydown", onNavKeydown));
  }

  private setTab(tab: TabId): void {
    this.activeTab = tab;
    for (const btn of this.tabBtns) {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const panel of this.panels) {
      panel.hidden = panel.dataset.panel !== tab;
    }
  }

  // ---- Graphics -------------------------------------------------------------

  private buildThemeOptions(container: HTMLElement): void {
    for (const theme of THEMES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-card";
      btn.dataset.themeOption = theme.id;
      btn.setAttribute("aria-pressed", "false");

      const swatches = document.createElement("span");
      swatches.className = "theme-swatches";
      swatches.setAttribute("aria-hidden", "true");
      for (const color of theme.swatches) {
        const swatch = document.createElement("span");
        swatch.style.background = color;
        swatches.appendChild(swatch);
      }

      const name = document.createElement("span");
      name.className = "theme-card-name";
      name.textContent = theme.name;

      const desc = document.createElement("span");
      desc.className = "theme-card-desc";
      desc.textContent = theme.description;

      btn.append(swatches, name, desc);
      container.appendChild(btn);
      this.themeButtons.push(btn);
    }
  }

  // ---- Preferences ----------------------------------------------------------

  private bindPreferences(): void {
    for (const btn of this.themeButtons) {
      const onThemeClick = (): void => {
        const theme = btn.dataset.themeOption as UserPreferences["theme"];
        if (theme === this.prefs.theme) return;
        this.prefs = updatePreferences({ theme });
      };
      btn.addEventListener("click", onThemeClick);
      this.disposers.push(() => btn.removeEventListener("click", onThemeClick));
    }

    for (const btn of this.densityButtons) {
      const onDensityClick = (): void => {
        const density = btn.dataset.density as UserPreferences["density"];
        if (density === this.prefs.density) return;
        this.prefs = updatePreferences({ density });
      };
      btn.addEventListener("click", onDensityClick);
      this.disposers.push(() => btn.removeEventListener("click", onDensityClick));
    }

    const onCrtChange = (): void => {
      this.prefs = updatePreferences({ crtEffect: this.crtInput.checked });
    };
    this.crtInput.addEventListener("change", onCrtChange);
    this.disposers.push(() => this.crtInput.removeEventListener("change", onCrtChange));

    for (const btn of this.motionButtons) {
      const onMotionClick = (): void => {
        const motion = btn.dataset.motionOption as UserPreferences["motion"];
        if (motion === this.prefs.motion) return;
        this.prefs = updatePreferences({ motion });
      };
      btn.addEventListener("click", onMotionClick);
      this.disposers.push(() => btn.removeEventListener("click", onMotionClick));
    }

    for (const btn of this.hudSizeButtons) {
      const onHudSizeClick = (): void => {
        const hudSize = btn.dataset.hudSize as HudSize;
        if (hudSize === this.prefs.hudSize) return;
        this.prefs = updatePreferences({ hudSize });
      };
      btn.addEventListener("click", onHudSizeClick);
      this.disposers.push(() => btn.removeEventListener("click", onHudSizeClick));
    }

    const onHudGradientChange = (): void => {
      this.prefs = updatePreferences({ hudGradientMap: this.hudGradientInput.checked });
    };
    this.hudGradientInput.addEventListener("change", onHudGradientChange);
    this.disposers.push(() =>
      this.hudGradientInput.removeEventListener("change", onHudGradientChange),
    );

    const onHudCadeChange = (): void => {
      this.prefs = updatePreferences({ hudCadeCam: this.hudCadeInput.checked });
    };
    this.hudCadeInput.addEventListener("change", onHudCadeChange);
    this.disposers.push(() =>
      this.hudCadeInput.removeEventListener("change", onHudCadeChange),
    );

    const onHudNextChange = (): void => {
      this.prefs = updatePreferences({ hudNextSet: this.hudNextInput.checked });
    };
    this.hudNextInput.addEventListener("change", onHudNextChange);
    this.disposers.push(() =>
      this.hudNextInput.removeEventListener("change", onHudNextChange),
    );

    const onHudMetricsChange = (): void => {
      this.prefs = updatePreferences({ hudMetrics: this.hudMetricsInput.checked });
    };
    this.hudMetricsInput.addEventListener("change", onHudMetricsChange);
    this.disposers.push(() =>
      this.hudMetricsInput.removeEventListener("change", onHudMetricsChange),
    );

    const onHudOpacityInput = (): void => {
      const hudOpacityPct = Number(this.hudOpacityInput.value);
      if (
        !Number.isFinite(hudOpacityPct) ||
        hudOpacityPct === this.prefs.hudOpacityPct
      ) {
        return;
      }
      this.prefs = updatePreferences({ hudOpacityPct });
    };
    this.hudOpacityInput.addEventListener("input", onHudOpacityInput);
    this.disposers.push(() =>
      this.hudOpacityInput.removeEventListener("input", onHudOpacityInput),
    );

    const onHudAutoOpenChange = (): void => {
      this.prefs = updatePreferences({ hudAutoOpen: this.hudAutoOpenInput.checked });
    };
    this.hudAutoOpenInput.addEventListener("change", onHudAutoOpenChange);
    this.disposers.push(() =>
      this.hudAutoOpenInput.removeEventListener("change", onHudAutoOpenChange),
    );

    const onHudClickThroughChange = (): void => {
      this.prefs = updatePreferences({
        hudClickThrough: this.hudClickThroughInput.checked,
      });
    };
    this.hudClickThroughInput.addEventListener("change", onHudClickThroughChange);
    this.disposers.push(() =>
      this.hudClickThroughInput.removeEventListener("change", onHudClickThroughChange),
    );

    const onTrainerDifficultyInput = (): void => {
      const trainerDifficultyPct = Number(this.trainerDifficultyInput.value);
      if (
        !Number.isFinite(trainerDifficultyPct) ||
        trainerDifficultyPct === this.prefs.trainerDifficultyPct
      ) {
        return;
      }
      this.prefs = updatePreferences({ trainerDifficultyPct });
    };
    this.trainerDifficultyInput.addEventListener("input", onTrainerDifficultyInput);
    this.disposers.push(() =>
      this.trainerDifficultyInput.removeEventListener("input", onTrainerDifficultyInput),
    );

    const onPreventSleepChange = (): void => {
      this.prefs = updatePreferences({
        preventSleepDuringRides: this.preventSleepInput.checked,
      });
    };
    this.preventSleepInput.addEventListener("change", onPreventSleepChange);
    this.disposers.push(() =>
      this.preventSleepInput.removeEventListener("change", onPreventSleepChange),
    );
  }

  private syncFromPrefs(): void {
    const prefs = this.prefs;
    for (const btn of this.themeButtons) {
      const active = btn.dataset.themeOption === prefs.theme;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    for (const btn of this.densityButtons) {
      const active = btn.dataset.density === prefs.density;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    this.crtInput.checked = prefs.crtEffect;
    for (const btn of this.motionButtons) {
      const active = btn.dataset.motionOption === prefs.motion;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }

    for (const btn of this.hudSizeButtons) {
      const active = btn.dataset.hudSize === prefs.hudSize;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    this.hudGradientInput.checked = prefs.hudGradientMap;
    this.hudCadeInput.checked = prefs.hudCadeCam;
    this.hudNextInput.checked = prefs.hudNextSet;
    this.hudMetricsInput.checked = prefs.hudMetrics;
    this.hudOpacityInput.value = String(prefs.hudOpacityPct);
    this.hudOpacityInput.setAttribute("aria-valuetext", `${prefs.hudOpacityPct}%`);
    this.hudOpacityValue.textContent = `${prefs.hudOpacityPct}%`;
    this.hudAutoOpenInput.checked = prefs.hudAutoOpen;
    this.hudClickThroughInput.checked = prefs.hudClickThrough;
    this.trainerDifficultyInput.value = String(prefs.trainerDifficultyPct);
    this.trainerDifficultyInput.setAttribute(
      "aria-valuetext",
      `${prefs.trainerDifficultyPct}%`,
    );
    this.trainerDifficultyValue.textContent = `${prefs.trainerDifficultyPct}%`;
    this.preventSleepInput.checked = prefs.preventSleepDuringRides;
  }

  // ---- Sensors --------------------------------------------------------------

  private buildGroups(container: HTMLElement): void {
    for (const { kind, title, hint } of SENSOR_KINDS) {
      const section = document.createElement("section");
      section.className = "sensor-group";
      section.innerHTML = `
        <div class="sensor-head">
          <div class="sensor-heading">
            <h3></h3>
            <p class="sensor-hint"></p>
          </div>
          <button class="scan" type="button">Scan</button>
        </div>
        <ul class="device-list"></ul>
        <div class="empty">No devices found. Click Scan.</div>
      `;
      (section.querySelector("h3") as HTMLElement).textContent = title;
      (section.querySelector(".sensor-hint") as HTMLElement).textContent = hint;
      container.appendChild(section);

      const scanBtn = section.querySelector(".scan") as HTMLButtonElement;
      const onScanClick = (): void => this.callbacks.onScan();
      scanBtn.addEventListener("click", onScanClick);
      this.disposers.push(() => scanBtn.removeEventListener("click", onScanClick));

      this.groups.set(kind, {
        kind,
        listEl: section.querySelector(".device-list") as HTMLUListElement,
        emptyEl: section.querySelector(".empty") as HTMLElement,
        scanBtn,
      });
    }
  }

  private renderSensors(): void {
    const { connected, devices } = this.store.state;
    for (const group of this.groups.values()) {
      group.scanBtn.disabled = !connected;
      const list = devices.filter((d) => d.kind === group.kind);
      group.listEl.innerHTML = "";
      group.emptyEl.hidden = list.length > 0;
      group.emptyEl.textContent = connected
        ? "No devices found. Click Scan."
        : "Not connected to the server.";

      for (const d of list) {
        const li = document.createElement("li");

        const name = document.createElement("span");
        name.className = "name";
        name.textContent = d.name && d.name !== d.id ? d.name : d.id;

        const status = document.createElement("span");
        status.className = `badge${d.connected ? " connected" : ""}`;
        status.textContent = d.connected ? "connected" : "available";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = d.connected ? "Active" : "Select";
        btn.disabled = d.connected || !connected;
        btn.addEventListener("click", () => this.callbacks.onSelectDevice(d.kind, d.id));

        li.append(name, status, btn);
        group.listEl.appendChild(li);
      }
    }
  }
}
