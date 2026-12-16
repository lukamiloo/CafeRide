import { defineConfig } from "vite";

// Builds the desktop renderer (dashboard + HUD) to dist/. `base: "./"` keeps
// asset URLs relative so Electron can load the pages via `loadFile` (file://).
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: "index.html",
        hud: "hud.html",
      },
    },
  },
});
