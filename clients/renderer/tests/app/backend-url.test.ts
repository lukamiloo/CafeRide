import { describe, expect, it } from "vitest";
import {
  FALLBACK_BACKEND_PORT,
  formatBackendHost,
  normalizeRuntimeBackendWsUrl,
  resolveBackendWsUrl,
} from "../../src/app/backend-url";

describe("renderer backend URL resolution", () => {
  it("uses a valid runtime bridge URL and normalizes it", () => {
    expect(resolveBackendWsUrl("ws://127.0.0.1:54321", "localhost")).toBe(
      "ws://127.0.0.1:54321",
    );
    expect(resolveBackendWsUrl("ws://localhost:19002/", "example.test")).toBe(
      "ws://localhost:19002",
    );
    expect(resolveBackendWsUrl("wss://localhost:9443", undefined)).toBe(
      "wss://localhost:9443",
    );
  });

  it("falls back to the plain browser/default localhost:9002 endpoint", () => {
    expect(FALLBACK_BACKEND_PORT).toBe(9002);
    expect(resolveBackendWsUrl(undefined, "localhost")).toBe("ws://localhost:9002");
    expect(resolveBackendWsUrl(undefined, "192.168.1.9")).toBe(
      "ws://192.168.1.9:9002",
    );
    expect(resolveBackendWsUrl("", "")).toBe("ws://localhost:9002");
    expect(resolveBackendWsUrl("http://localhost:9002", "dev.local")).toBe(
      "ws://dev.local:9002",
    );
    expect(resolveBackendWsUrl("ws://user:pass@localhost:9002", "dev.local")).toBe(
      "ws://dev.local:9002",
    );
  });

  it("brackets bare IPv6 hostnames for ws:// URLs", () => {
    expect(formatBackendHost("::1")).toBe("[::1]");
    expect(formatBackendHost("[::1]")).toBe("[::1]");
    expect(resolveBackendWsUrl(null, "::1")).toBe("ws://[::1]:9002");
    expect(normalizeRuntimeBackendWsUrl("ws://[::1]:9002")).toBe(
      "ws://[::1]:9002",
    );
  });
});
