// Single-page screen switcher for the dashboard window. Clicks on elements with
// [data-screen] request navigation; `beforeNavigate` can intercept (e.g. to ask
// about ending an active workout first).
export type ScreenName = "home" | "ride" | "workouts" | "settings" | "bike-locker" | "friends";

export interface ScreenHandle {
  readonly el: HTMLElement;
  onShow?(): void;
  onHide?(): void;
  dispose?(): void;
}

export type BeforeNavigate = (target: ScreenName, freeRide: boolean) => boolean;

export class Router {
  private currentName: ScreenName = "home";
  private disposed = false;

  private readonly onClick = (ev: Event): void => {
    if (this.disposed) return;
    const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-screen]");
    if (!target?.dataset.screen) return;
    const screen = target.dataset.screen as ScreenName;
    if (!(screen in this.screens)) return;
    // Home's Free Ride card and explicit data-free-ride triggers open the Free
    // Ride picker/flow; other [data-screen] buttons navigate normally.
    const freeRide =
      (target.classList.contains("home-card") && screen === "ride") ||
      target.dataset.freeRide === "true";
    this.request(screen, { freeRide });
  };

  constructor(
    private readonly screens: Record<ScreenName, ScreenHandle>,
    private readonly beforeNavigate: BeforeNavigate,
  ) {
    for (const key of Object.keys(screens) as ScreenName[]) {
      screens[key].el.hidden = true;
    }
    document.addEventListener("click", this.onClick);
    this.show("home");
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener("click", this.onClick);
    for (const key of Object.keys(this.screens) as ScreenName[]) {
      this.screens[key].dispose?.();
    }
  }

  get current(): ScreenName {
    return this.currentName;
  }

  request(target: ScreenName, options: { freeRide?: boolean } = {}): void {
    if (this.disposed) return;
    const freeRide = options.freeRide ?? false;
    if (!this.beforeNavigate(target, freeRide)) return;
    this.show(target);
  }

  show(name: ScreenName): void {
    const prev = this.screens[this.currentName];
    for (const key of Object.keys(this.screens) as ScreenName[]) {
      this.screens[key].el.hidden = key !== name;
    }
    if (prev !== this.screens[name]) prev?.onHide?.();
    this.currentName = name;
    this.screens[name].onShow?.();
  }
}
