// Resolves the runtime backend WebSocket URL for the renderer. Electron main
// supplies the address through the narrow preload bridge (packaged builds pick
// a free port; dev.sh passes the configured port); plain browser dev falls back
// to the historical localhost:9002 default.

export const FALLBACK_BACKEND_PORT = 9002;

export function normalizeRuntimeBackendWsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  return `${parsed.protocol}//${parsed.host}`;
}

export function formatBackendHost(hostname: string | undefined): string {
  const trimmed = (hostname ?? "").trim();
  if (trimmed.length === 0) return "localhost";
  // IPv6 literals need brackets inside ws:// URLs; location.hostname already
  // includes them in browsers that expose the bracket form.
  if (trimmed.includes(":") && !trimmed.startsWith("[")) return `[${trimmed}]`;
  return trimmed;
}

export function resolveBackendWsUrl(
  candidate: unknown,
  hostname: string | undefined,
): string {
  const normalized = normalizeRuntimeBackendWsUrl(candidate);
  if (normalized) return normalized;
  return `ws://${formatBackendHost(hostname)}:${FALLBACK_BACKEND_PORT}`;
}
