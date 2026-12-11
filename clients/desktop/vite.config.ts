import { defineConfig } from "vite";

// Builds the HUD renderer to dist/. `base: "./"` makes asset URLs relative so
// the built index.html can be loaded via `loadFile` (file://) inside Electron.
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
