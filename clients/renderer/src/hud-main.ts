import "./styles/tokens.css";
import "./styles/hud.css";

import { AppStore } from "./app/store";
import { createTelemetryClient } from "./app/telemetry";
import { HudScreen } from "./screens/hud";

const root = document.getElementById("app") as HTMLElement;
const store = new AppStore();
const hud = new HudScreen(store);
root.append(hud.el);
const client = createTelemetryClient(store);
client.start();
