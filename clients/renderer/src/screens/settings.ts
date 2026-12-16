import {
  DEVICE_KIND_CADENCE,
  DEVICE_KIND_HR,
  DEVICE_KIND_TRAINER,
} from "@caferide/core";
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

const SENSOR_KINDS: { kind: number; title: string }[] = [
  { kind: DEVICE_KIND_TRAINER, title: "Trainer / Power Meter" },
  { kind: DEVICE_KIND_HR, title: "Heart Rate" },
  { kind: DEVICE_KIND_CADENCE, title: "Cadence" },
];

export class SettingsScreen {
  readonly el: HTMLElement;
  private readonly groups = new Map<number, SensorGroup>();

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
        <span class="muted">Sensor connections</span>
      </div>
      <div class="sensors"></div>
    `;
    this.buildGroups(this.el.querySelector(".sensors") as HTMLElement);
    store.subscribe(() => this.render());
    this.render();
  }

  private buildGroups(container: HTMLElement): void {
    for (const { kind, title } of SENSOR_KINDS) {
      const section = document.createElement("section");
      section.className = "sensor-group";
      section.innerHTML = `
        <div class="sensor-head">
          <h3></h3>
          <button class="scan" type="button">Scan</button>
        </div>
        <ul class="device-list"></ul>
        <div class="empty">No devices found. Click Scan.</div>
      `;
      (section.querySelector("h3") as HTMLElement).textContent = title;
      container.appendChild(section);

      const scanBtn = section.querySelector(".scan") as HTMLButtonElement;
      scanBtn.addEventListener("click", () => this.callbacks.onScan());

      this.groups.set(kind, {
        kind,
        listEl: section.querySelector(".device-list") as HTMLUListElement,
        emptyEl: section.querySelector(".empty") as HTMLElement,
        scanBtn,
      });
    }
  }

  private render(): void {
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
