// Loopback PKCE callback listener for desktop sign-in: URL building, static
// callback pages, code/error parsing, single-use behavior, cancel, timeout and
// port-in-use failure. Uses real ephemeral 127.0.0.1 ports; no external calls.
import { afterEach, describe, expect, it } from "vitest";
import {
  LoopbackCallbackServer,
  buildLoopbackUrl,
  escapeHtml,
  renderCallbackPage,
  type CallbackPage,
  type CallbackQuery,
} from "../../../desktop/electron/auth-redirect";

const servers: LoopbackCallbackServer[] = [];

function track(server: LoopbackCallbackServer): LoopbackCallbackServer {
  servers.push(server);
  return server;
}

afterEach(() => {
  while (servers.length > 0) servers.pop()?.close();
});

const successPage = async (): Promise<CallbackPage> => ({
  ok: true,
  title: "You're signed in",
  message: "You can close this tab and return to CafeRide.",
});

describe("loopback redirect helpers", () => {
  it("builds redirect URLs for both loopback hosts", () => {
    expect(buildLoopbackUrl({ host: "127.0.0.1", port: 53123, path: "/callback" }, 53123)).toBe(
      "http://127.0.0.1:53123/callback",
    );
    expect(buildLoopbackUrl({ host: "localhost", port: 0, path: "/auth/cb" }, 43210)).toBe(
      "http://localhost:43210/auth/cb",
    );
  });

  it("escapes HTML and renders a self-contained callback page with no query echo", () => {
    expect(escapeHtml(`<img src="x" onerror='y'>&`)).toBe(
      "&lt;img src=&quot;x&quot; onerror=&#39;y&#39;&gt;&amp;",
    );
    const html = renderCallbackPage({
      ok: false,
      title: "Sign-in didn't finish",
      message: "<script>alert(1)</script>",
    });
    expect(html).toContain("Sign-in didn&#39;t finish");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).not.toMatch(/https?:\/\//);
    expect(renderCallbackPage({ ok: true, title: "Done", message: "Close this tab." })).toContain("✓");
  });
});

describe("loopback callback server", () => {
  it("binds 127.0.0.1 on an ephemeral port, parses the code and answers once", async () => {
    const queries: CallbackQuery[] = [];
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async (query) => {
          queries.push(query);
          return successPage();
        },
      }),
    );
    const { redirectUrl } = await server.start();
    expect(redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(server.url).toBe(redirectUrl);

    const response = await fetch(`${redirectUrl}?code=abc123&sb_flow_id=flow-1&state=ignored`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    const body = await response.text();
    expect(body).toContain("You&#39;re signed in");
    expect(body).toContain("close this tab");

    const outcome = await server.wait();
    expect(outcome).toEqual({ kind: "code", code: "abc123", flowId: "flow-1" });
    expect(queries).toEqual([
      { code: "abc123", error: null, errorDescription: null, flowId: "flow-1", state: "ignored" },
    ]);

    // The listener is closed after the first callback: nothing left on the port.
    await expect(fetch(`${redirectUrl}?code=abc123`)).rejects.toThrow();
  });

  it("reports provider errors with a 400 page and resolves an error outcome", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => ({
          ok: false,
          title: "Sign-in wasn't completed",
          message: "Sign-in was cancelled.",
        }),
      }),
    );
    const { redirectUrl } = await server.start();
    const response = await fetch(
      `${redirectUrl}?error=access_denied&error_description=User+denied+consent`,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Sign-in was cancelled.");
    expect(await server.wait()).toEqual({
      kind: "error",
      error: "access_denied",
      description: "User denied consent",
    });
  });

  it("treats a callback without code or error as an error outcome and never echoes params", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async (query) => ({
          ok: false,
          title: "Missing",
          message: query.code ? "code" : "This sign-in link is missing its code.",
        }),
      }),
    );
    const { redirectUrl } = await server.start();
    const response = await fetch(`${redirectUrl}?code=<script>alert(1)</script>`);
    const body = await response.text();
    expect(response.status).toBe(400);
    expect(body).not.toContain("<script>");
    expect(body).not.toContain("alert(1)");
    // Code was present (even though the handler rendered an error page).
    expect(await server.wait()).toMatchObject({ kind: "code", code: "<script>alert(1)</script>" });
  });

  it("ignores other paths and methods while keeping the listener open", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => successPage(),
      }),
    );
    const { redirectUrl } = await server.start();
    const notFound = await fetch(`${redirectUrl.replace("/callback", "/favicon.ico")}`);
    expect(notFound.status).toBe(404);
    const wrongMethod = await fetch(redirectUrl, { method: "POST" });
    expect(wrongMethod.status).toBe(405);
    // Still listening for the real callback.
    const ok = await fetch(`${redirectUrl}?code=after-noise`);
    expect(ok.status).toBe(200);
    expect(await server.wait()).toMatchObject({ kind: "code", code: "after-noise" });
  });

  it("handles missing code/error params as a generic error outcome", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => ({
          ok: false,
          title: "Missing code",
          message: "This sign-in link is missing its code.",
        }),
      }),
    );
    const { redirectUrl } = await server.start();
    const response = await fetch(redirectUrl);
    expect(response.status).toBe(400);
    expect(await server.wait()).toEqual({ kind: "error", error: "missing_code", description: null });
  });

  it("survives a throwing callback handler with a generic error page", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => {
          throw new Error("handler exploded");
        },
      }),
    );
    const { redirectUrl } = await server.start();
    const response = await fetch(`${redirectUrl}?code=boom`);
    expect(response.status).toBe(400);
    const body = await response.text();
    expect(body).toContain("Sign-in didn&#39;t finish");
    expect(body).not.toContain("handler exploded");
    expect(await server.wait()).toMatchObject({ kind: "code", code: "boom" });
  });

  it("cancels pending waits and closes the listener", async () => {
    let called = false;
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => {
          called = true;
          return successPage();
        },
      }),
    );
    const { redirectUrl } = await server.start();
    server.cancel();
    expect(await server.wait()).toEqual({ kind: "cancelled" });
    await expect(fetch(`${redirectUrl}?code=late`)).rejects.toThrow();
    expect(called).toBe(false);
    // Idempotent close/cancel.
    server.close();
    server.cancel();
  });

  it("times out after the configured interval and closes the port", async () => {
    const server = track(
      new LoopbackCallbackServer({
        timeoutMs: 40,
        onCallback: async () => successPage(),
      }),
    );
    const { redirectUrl } = await server.start();
    expect(await server.wait()).toEqual({ kind: "timeout" });
    await expect(fetch(`${redirectUrl}?code=too-late`)).rejects.toThrow();
  });

  it("rejects when a pinned redirect port is already in use", async () => {
    const first = track(
      new LoopbackCallbackServer({
        timeoutMs: 5000,
        onCallback: async () => successPage(),
      }),
    );
    const { redirectUrl } = await first.start();
    const port = Number(new URL(redirectUrl).port);
    const second = track(
      new LoopbackCallbackServer({
        redirect: { host: "127.0.0.1", port, path: "/callback" },
        timeoutMs: 5000,
        onCallback: async () => successPage(),
      }),
    );
    await expect(second.start()).rejects.toThrow();
    // First listener still works after the failed second bind.
    const response = await fetch(`${redirectUrl}?code=still-here`);
    expect(response.status).toBe(200);
  });

  it("uses a pinned redirect port and custom path from configuration", async () => {
    // Discover a free port, release it, then ask the server to pin it.
    const probe = track(
      new LoopbackCallbackServer({ timeoutMs: 5000, onCallback: async () => successPage() }),
    );
    const { redirectUrl } = await probe.start();
    const port = Number(new URL(redirectUrl).port);
    probe.close();
    const pinned = track(
      new LoopbackCallbackServer({
        redirect: { host: "127.0.0.1", port, path: "/auth/callback" },
        timeoutMs: 5000,
        onCallback: async () => successPage(),
      }),
    );
    const started = await pinned.start();
    expect(started.redirectUrl).toBe(`http://127.0.0.1:${port}/auth/callback`);
    const response = await fetch(`${started.redirectUrl}?code=pinned`);
    expect(response.status).toBe(200);
    expect(await pinned.wait()).toMatchObject({ kind: "code", code: "pinned" });
  });
});
