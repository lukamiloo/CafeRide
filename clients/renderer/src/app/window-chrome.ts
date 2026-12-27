// Custom window titlebar for Linux and Windows Electron windows. macOS keeps
// its native traffic-light frame; everywhere else the main process is
// frameless and the renderer draws the usual minimize / maximize / close
// controls, wired through the preload windowControls bridge.
import type { CaferideBridge } from "../../../desktop/electron/hud-contract";
import type { WindowControlState } from "../../../desktop/electron/window-contract";

type WindowChromeBridge = Pick<CaferideBridge, "platform" | "windowControls">;

export interface WindowTitlebarHandle {
  readonly el: HTMLElement;
  dispose(): void;
}

const ICON_MINIMIZE = `<svg viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="5" width="8" height="1" fill="currentColor"/></svg>`;
const ICON_MAXIMIZE = `<svg viewBox="0 0 10 10" aria-hidden="true"><rect x="1.5" y="1.5" width="7" height="7" fill="none" stroke="currentColor" stroke-width="1"/></svg>`;
const ICON_RESTORE = `<svg viewBox="0 0 10 10" aria-hidden="true"><rect x="3" y="1" width="6" height="6" fill="none" stroke="currentColor" stroke-width="1"/><rect x="1" y="3" width="6" height="6" fill="currentColor"/><rect x="2" y="4" width="4" height="4" fill="var(--bg)"/></svg>`;
const ICON_CLOSE = `<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2L8 8M8 2L2 8" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>`;

export function usesCustomWindowTitlebar(
  bridge: WindowChromeBridge | undefined,
): boolean {
  return (
    !!bridge &&
    !!bridge.windowControls &&
    (bridge.platform === "linux" || bridge.platform === "win32")
  );
}

export function mountWindowTitlebar(
  bridge: WindowChromeBridge | undefined,
  doc: Document = document,
): WindowTitlebarHandle | null {
  if (!bridge || !usesCustomWindowTitlebar(bridge)) return null;
  const controls = bridge.windowControls;

  const el = doc.createElement("header");
  el.className = "window-titlebar";
  el.dataset.platform = bridge.platform;
  el.innerHTML = `
    <span class="window-titlebar-title">CafeRide</span>
    <div class="window-titlebar-actions">
      <button type="button" class="window-control" data-window-action="minimize" aria-label="Minimize" title="Minimize">${ICON_MINIMIZE}</button>
      <button type="button" class="window-control" data-window-action="maximize" aria-label="Maximize" title="Maximize">${ICON_MAXIMIZE}</button>
      <button type="button" class="window-control" data-window-action="close" aria-label="Close" title="Close">${ICON_CLOSE}</button>
    </div>`;

  const maximizeBtn = el.querySelector<HTMLButtonElement>(
    '[data-window-action="maximize"]',
  );
  const applyState = (state: WindowControlState): void => {
    const maximized = !!state.maximized;
    doc.body.classList.toggle("window-is-fullscreen", !!state.fullscreen);
    if (!maximizeBtn) return;
    const label = maximized ? "Restore" : "Maximize";
    maximizeBtn.setAttribute("aria-label", label);
    maximizeBtn.title = label;
    maximizeBtn.innerHTML = maximized ? ICON_RESTORE : ICON_MAXIMIZE;
  };

  const onClick = (ev: Event): void => {
    const target = ev.target as HTMLElement | null;
    const button = target?.closest<HTMLButtonElement>("[data-window-action]");
    if (!button || !el.contains(button)) return;
    switch (button.dataset.windowAction) {
      case "minimize":
        controls.minimize();
        break;
      case "maximize":
        controls.toggleMaximize();
        break;
      case "close":
        controls.close();
        break;
    }
  };
  const onDoubleClick = (ev: MouseEvent): void => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest("[data-window-action]")) return;
    controls.toggleMaximize();
  };

  el.addEventListener("click", onClick);
  el.addEventListener("dblclick", onDoubleClick);
  const offState = controls.onStateChange(applyState);
  void Promise.resolve(controls.getState())
    .then(applyState)
    .catch(() => {
      // Window state is cosmetic; a failed query leaves the default icons.
    });

  doc.body.classList.add("has-window-titlebar");
  doc.body.insertBefore(el, doc.body.firstChild);

  return {
    el,
    dispose(): void {
      offState();
      el.removeEventListener("click", onClick);
      el.removeEventListener("dblclick", onDoubleClick);
      el.remove();
      doc.body.classList.remove("has-window-titlebar", "window-is-fullscreen");
    },
  };
}
