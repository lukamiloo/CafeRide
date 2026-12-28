// Resolves the built renderer directory (dashboard + HUD) in both source
// checkouts and packaged builds. electron-builder copies `clients/renderer/dist`
// into `<resources>/renderer/dist`, so packaged windows load it from
// `process.resourcesPath` instead of the source tree layout.
import { app } from "electron";
import * as path from "path";

export function rendererDistDir(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "renderer", "dist");
  }
  return path.join(__dirname, "../../renderer/dist");
}
