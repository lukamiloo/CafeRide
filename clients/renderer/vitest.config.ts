import { defineConfig } from "vitest/config";

// Pure-module unit tests. Tests live in the top-level tests/ tree (mirroring
// src/) and all tested modules are DOM/canvas-free (preferences stubs window
// per test), so the fast node environment is enough.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
