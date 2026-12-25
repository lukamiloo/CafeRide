import { defineConfig } from "vitest/config";

// Pure-module unit tests. All tested modules are DOM/canvas-free (preferences
// stubs window per test), so the fast node environment is enough.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
