// MainWindow — the primary dashboard window. Hosts the existing web dashboard
// rather than duplicating it: in dev it loads the web Vite dev server, in a
// packaged build the built dashboard.
import { Window } from "./window";
import * as path from "path";

export class MainWindow extends Window {
  constructor() {
    super({
      width: 1280,
      height: 800,
      preload: path.join(__dirname, "preload.js"),
    });
  }

  load(): void {
    const url = process.env.CAFERIDE_DASHBOARD_URL ?? "http://localhost:5173";
    void this.win.loadURL(url);
  }
}
