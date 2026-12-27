// Loopback HTTP callback listener for desktop auth flows (magic link + OAuth
// PKCE). Electron main binds an ephemeral http://127.0.0.1:<port>/callback
// listener before sending the e-mail / opening the system browser; the account
// server redirects back with a single-use `code`, which the service exchanges
// for a session. The listener closes on the first callback, timeout or cancel.
//
// Response pages are static, escaped HTML with no external resources and never
// echo query parameters (an attacker-controlled link cannot inject content).
import * as http from "node:http";
import { DEFAULT_AUTH_REDIRECT, type LoopbackRedirectConfig } from "./auth-config";

export interface CallbackQuery {
  code: string | null;
  error: string | null;
  errorDescription: string | null;
  flowId: string | null;
  // OAuth state echoed back by providers (Strava connections validate this
  // against the flow's random state; Supabase PKCE flows ignore it).
  state: string | null;
}

export interface CallbackPage {
  ok: boolean;
  title: string;
  message: string;
}

export type LoopbackOutcome =
  | { kind: "code"; code: string; flowId: string | null }
  | { kind: "error"; error: string; description: string | null }
  | { kind: "timeout" }
  | { kind: "cancelled" };

export interface LoopbackCallbackServerOptions {
  redirect?: LoopbackRedirectConfig;
  timeoutMs: number;
  onCallback: (query: CallbackQuery) => Promise<CallbackPage>;
}

export const MAGIC_LINK_TIMEOUT_MS = 15 * 60 * 1000;
export const OAUTH_TIMEOUT_MS = 5 * 60 * 1000;

export function buildLoopbackUrl(redirect: LoopbackRedirectConfig, port: number): string {
  return `http://${redirect.host}:${port}${redirect.path}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderCallbackPage(page: CallbackPage): string {
  const title = escapeHtml(page.title);
  const message = escapeHtml(page.message);
  const accent = page.ok ? "#4fd1c5" : "#fb7185";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · CafeRide</title>
<style>
  :root { color-scheme: dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: radial-gradient(circle at 50% 0%, #1a2740, #090c14 70%);
    color: #eef1f8;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  main {
    max-width: 26rem; margin: 1.5rem; padding: 1.6rem 1.5rem;
    background: linear-gradient(165deg, #19233a, #0e1422);
    border: 2px solid rgba(232, 236, 244, 0.16); border-radius: 0.7rem;
    box-shadow: 4px 4px 0 rgba(0, 0, 0, 0.45); text-align: center;
  }
  .mark {
    width: 2.4rem; height: 2.4rem; margin: 0 auto 0.9rem; border-radius: 0.6rem;
    display: grid; place-items: center; font: 900 1.2rem ui-monospace, Menlo, monospace;
    color: #061513; background: ${accent}; border: 2px solid #0a1514;
  }
  h1 { margin: 0 0 0.5rem; font-size: 1.15rem; letter-spacing: 0.01em; }
  p { margin: 0; font-size: 0.9rem; line-height: 1.5; color: #8c96ad; }
</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true">${page.ok ? "✓" : "!"}</div>
  <h1>${title}</h1>
  <p>${message}</p>
</main>
</body>
</html>`;
}

function sendHtml(res: http.ServerResponse, status: number, html: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Connection": "close",
  });
  res.end(html);
}

function sendText(res: http.ServerResponse, status: number, text: string): void {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "Connection": "close",
  });
  res.end(text);
}

export class LoopbackCallbackServer {
  private server: http.Server | null = null;
  private readonly outcome: Promise<LoopbackOutcome>;
  private resolveOutcome!: (outcome: LoopbackOutcome) => void;
  private timer: NodeJS.Timeout | null = null;
  private settled = false;
  private handling = false;
  private redirectUrl: string | null = null;

  constructor(private readonly options: LoopbackCallbackServerOptions) {
    this.outcome = new Promise((resolve) => {
      this.resolveOutcome = resolve;
    });
  }

  get url(): string | null {
    return this.redirectUrl;
  }

  // Binds the listener and resolves with the exact redirect URL to give the
  // auth server. Rejects (e.g. EADDRINUSE for a pinned override port) after
  // cleaning up, so callers can surface a generic failure.
  start(): Promise<{ redirectUrl: string }> {
    const redirect = this.options.redirect ?? DEFAULT_AUTH_REDIRECT;
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => this.handleRequest(req, res));
      this.server = server;
      const onError = (error: Error): void => {
        server.removeListener("listening", onListening);
        this.server = null;
        reject(error);
      };
      const onListening = (): void => {
        server.removeListener("error", onError);
        const address = server.address();
        if (address === null || typeof address === "string") {
          server.close();
          this.server = null;
          reject(new Error("loopback listener did not bind a TCP port"));
          return;
        }
        this.redirectUrl = buildLoopbackUrl(redirect, address.port);
        this.timer = setTimeout(() => {
          this.settle({ kind: "timeout" }, true);
        }, Math.max(1, this.options.timeoutMs));
        this.timer.unref?.();
        resolve({ redirectUrl: this.redirectUrl });
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(redirect.port, redirect.host);
    });
  }

  wait(): Promise<LoopbackOutcome> {
    return this.outcome;
  }

  // Stops waiting and closes the listener without waiting for a callback.
  cancel(): void {
    this.settle({ kind: "cancelled" }, true);
  }

  // Idempotent close. Before settlement this cancels the wait and tears down
  // the listener immediately; after a callback response it is a no-op so the
  // just-written page can flush (a scheduled cleanup drops lingering sockets).
  // While a callback is being processed (e.g. the service signs in after the
  // code exchange) the socket stays open until its page has been written.
  close(): void {
    if (this.settled || this.handling) return;
    this.settle({ kind: "cancelled" }, true);
  }

  private settle(outcome: LoopbackOutcome, destroyConnections: boolean): void {
    if (this.settled) {
      if (destroyConnections) this.destroySockets();
      return;
    }
    this.settled = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const server = this.server;
    if (server) {
      try {
        server.close();
      } catch {
        // already closed
      }
      if (destroyConnections) {
        this.destroySockets();
      } else {
        // Let the just-written response flush, then drop any lingering socket.
        const timer = setTimeout(() => this.destroySockets(), 1500);
        timer.unref?.();
      }
    }
    this.resolveOutcome(outcome);
  }

  private destroySockets(): void {
    const server = this.server as
      | (http.Server & { closeAllConnections?: () => void })
      | null;
    try {
      server?.closeAllConnections?.();
    } catch {
      // best-effort
    }
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    const redirect = this.options.redirect ?? DEFAULT_AUTH_REDIRECT;
    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      sendText(res, 400, "Bad request");
      return;
    }
    if (url.pathname !== redirect.path) {
      sendText(res, 404, "Not found");
      return;
    }
    if (req.method !== "GET") {
      sendText(res, 405, "Method not allowed");
      return;
    }
    if (this.settled || this.handling) {
      sendHtml(
        res,
        410,
        renderCallbackPage({
          ok: false,
          title: "This link was already used",
          message: "Return to CafeRide and start sign-in again if you still need to.",
        }),
      );
      return;
    }
    this.handling = true;
    const query: CallbackQuery = {
      code: url.searchParams.get("code"),
      error: url.searchParams.get("error"),
      errorDescription: url.searchParams.get("error_description"),
      flowId: url.searchParams.get("sb_flow_id"),
      state: url.searchParams.get("state"),
    };
    void (async () => {
      let page: CallbackPage;
      try {
        page = await this.options.onCallback(query);
      } catch {
        page = {
          ok: false,
          title: "Sign-in didn't finish",
          message: "Return to CafeRide and try again.",
        };
      }
      let outcome: LoopbackOutcome;
      if (query.code) outcome = { kind: "code", code: query.code, flowId: query.flowId };
      else if (query.error) {
        outcome = { kind: "error", error: query.error, description: query.errorDescription };
      } else outcome = { kind: "error", error: "missing_code", description: null };
      sendHtml(res, page.ok ? 200 : 400, renderCallbackPage(page));
      this.settle(outcome, false);
    })();
  }
}
