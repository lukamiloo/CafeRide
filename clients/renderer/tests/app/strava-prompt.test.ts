// @vitest-environment jsdom
// Post-ride Strava prompt tests: connected-only gate, once-per-activity prompt,
// Upload/Skip/outcome/retry states, queueing, Escape handling and disposal.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalActivity } from "../../../desktop/electron/activity-contract";
import type {
  CaferideStravaBridge,
  StravaActionResult,
  StravaState,
} from "../../../desktop/electron/strava-contract";
import { updatePreferences } from "../../src/app/preferences";
import { StravaUploadPrompt } from "../../src/screens/ride/strava-upload-prompt";
import { makeActivity, nextRideId } from "./bike-locker-fixtures";

const prompts: StravaUploadPrompt[] = [];

afterEach(() => {
  while (prompts.length > 0) prompts.pop()?.dispose();
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
});

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for prompt state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function connectedState(overrides: Partial<StravaState> = {}): StravaState {
  return {
    status: "signed_in",
    configured: true,
    checking: false,
    connected: true,
    connection: {
      status: "active",
      scopes: ["activity:write", "read"],
      connectedAt: "2026-12-01T00:00:00.000Z",
      lastSyncAt: null,
      expiresAt: null,
    },
    pending: null,
    flowError: null,
    statusError: null,
    uploads: [],
    ...overrides,
  };
}

function disconnectedState(): StravaState {
  return {
    ...connectedState(),
    connected: false,
    connection: null,
  };
}

function makeBridge(initial: StravaState) {
  let state = initial;
  const listeners = new Set<(state: StravaState) => void>();
  const upload = vi.fn(
    async (_activityId: string): Promise<StravaActionResult> => ({
      ok: true,
      state,
      upload: {
        activityId: _activityId,
        provider: "strava",
        status: "uploaded",
        attempts: 1,
        nextAttemptAt: null,
        lastError: null,
        uploadedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      message: "Uploaded to Strava.",
    }),
  );
  const bridge: CaferideStravaBridge = {
    getState: vi.fn(async () => state),
    refresh: vi.fn(async () => state),
    connect: vi.fn(async () => ({ ok: true as const, state, message: "Finish connecting Strava in your browser." })),
    cancelConnect: vi.fn(async () => state),
    disconnect: vi.fn(async () => ({ ok: true as const, state, message: "Strava disconnected." })),
    upload,
    retry: vi.fn(async () => ({ ok: true as const, state, message: "Retrying Strava uploads." })),
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  return {
    bridge,
    upload,
    getState: bridge.getState,
    setState(next: StravaState) {
      state = next;
    },
    emit(next: StravaState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

function makePrompt(bridge: CaferideStravaBridge | null): StravaUploadPrompt {
  const prompt = new StravaUploadPrompt(bridge);
  prompts.push(prompt);
  return prompt;
}

function q<T extends HTMLElement>(prompt: StravaUploadPrompt, selector: string): T {
  const el = prompt.modal.el.querySelector(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el as T;
}

function ride(overrides: Partial<LocalActivity> = {}): LocalActivity {
  return makeActivity({
    id: nextRideId(),
    workoutName: "Sweet Spot 3x12",
    ...overrides,
  });
}

describe("Strava post-ride prompt", () => {
  it("never prompts when disconnected or signed out, and doesn't fake uploads", async () => {
    const h = makeBridge(disconnectedState());
    const prompt = makePrompt(h.bridge);
    await prompt.onRideSaved(ride());
    expect(prompt.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();
    expect(document.querySelector("#strava-upload-modal")?.hasAttribute("hidden")).toBe(true);

    const signedOut = makeBridge({ ...connectedState(), status: "signed_out", connected: false });
    const prompt2 = makePrompt(signedOut.bridge);
    await prompt2.onRideSaved(ride());
    expect(prompt2.isOpen).toBe(false);
    expect(signedOut.upload).not.toHaveBeenCalled();

    // "auto" and "skip" stay gated too: nothing uploads or prompts without an
    // active signed-in connection (including unconfigured builds).
    for (const mode of ["auto", "skip"] as const) {
      updatePreferences({ stravaPromptMode: mode });
      const disconnectedAuto = makeBridge(disconnectedState());
      const p1 = makePrompt(disconnectedAuto.bridge);
      await p1.onRideSaved(ride());
      expect(p1.isOpen).toBe(false);
      expect(disconnectedAuto.upload).not.toHaveBeenCalled();

      const unconfigured = makeBridge({ ...connectedState(), configured: false, connected: false });
      const p2 = makePrompt(unconfigured.bridge);
      await p2.onRideSaved(ride());
      expect(p2.isOpen).toBe(false);
      expect(unconfigured.upload).not.toHaveBeenCalled();

      const signedOutAuto = makeBridge({
        ...connectedState(),
        status: "signed_out",
        connected: false,
      });
      const p3 = makePrompt(signedOutAuto.bridge);
      await p3.onRideSaved(ride());
      expect(p3.isOpen).toBe(false);
      expect(signedOutAuto.upload).not.toHaveBeenCalled();
      updatePreferences({ stravaPromptMode: "ask" });
    }
  });

  it("prompts once per saved ride with Skip/Upload and lets Skip close without uploading", async () => {
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    const activity = ride({ workoutName: "Threshold Blocks" });
    await prompt.onRideSaved(activity);
    await until(() => prompt.currentPhase === "ask");
    expect(prompt.isOpen).toBe(true);
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Upload ride to Strava?");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Threshold Blocks");
    expect(q(prompt, "#strava-prompt-skip").textContent).toBe("Skip");
    expect(q(prompt, "#strava-prompt-upload").textContent).toBe("Upload to Strava");

    q<HTMLButtonElement>(prompt, "#strava-prompt-skip").click();
    expect(prompt.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();

    // Same saved ride never prompts twice.
    await prompt.onRideSaved(activity);
    expect(prompt.isOpen).toBe(false);

    // A second distinct saved ride prompts again.
    await prompt.onRideSaved(ride({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }));
    await until(() => prompt.currentPhase === "ask");
    expect(prompt.currentActivityId).toBe("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
  });

  it("shows uploading state, then uploaded/pending outcomes honestly", async () => {
    const h = makeBridge(connectedState());
    let release!: (result: StravaActionResult) => void;
    h.upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const prompt = makePrompt(h.bridge);
    const activity = ride();
    await prompt.onRideSaved(activity);
    await until(() => prompt.currentPhase === "ask");
    q<HTMLButtonElement>(prompt, "#strava-prompt-upload").click();
    expect(prompt.currentPhase).toBe("uploading");
    expect(q<HTMLButtonElement>(prompt, "#strava-prompt-uploading").disabled).toBe(true);
    expect(q(prompt, "#strava-upload-note").textContent).toBe("Uploading to Strava…");
    expect(prompt.handleEscape()).toBe(true);
    expect(prompt.currentPhase).toBe("uploading");
    release({
      ok: true,
      state: connectedState(),
      upload: {
        activityId: activity.id,
        provider: "strava",
        status: "uploaded",
        attempts: 1,
        nextAttemptAt: null,
        lastError: null,
        uploadedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      message: "Uploaded to Strava.",
    });
    await until(() => prompt.currentPhase === "uploaded");
    expect(h.upload).toHaveBeenCalledWith(activity.id);
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Uploaded to Strava");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Sweet Spot 3x12");
    q<HTMLButtonElement>(prompt, "#strava-prompt-done").click();
    expect(prompt.isOpen).toBe(false);

    h.upload.mockResolvedValueOnce({
      ok: true,
      state: connectedState(),
      upload: {
        activityId: activity.id,
        provider: "strava",
        status: "pending",
        attempts: 1,
        nextAttemptAt: "2026-12-21T10:15:00.000Z",
        lastError: "network",
        uploadedAt: null,
        updatedAt: new Date().toISOString(),
      },
      message: "Queued for Strava — we'll retry automatically if it doesn't finish.",
    });
    await prompt.onRideSaved(ride({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }));
    await until(() => prompt.currentPhase === "ask");
    q<HTMLButtonElement>(prompt, "#strava-prompt-upload").click();
    await until(() => prompt.currentPhase === "pending");
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Strava upload queued");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("retry automatically");
    q<HTMLButtonElement>(prompt, "#strava-prompt-done").click();
    expect(prompt.isOpen).toBe(false);
  });

  it("offers Try again for retryable failures and hides it for disconnected errors", async () => {
    const h = makeBridge(connectedState());
    h.upload.mockResolvedValueOnce({
      ok: false,
      error: { code: "network", message: "Can't reach the cloud right now. Try again." },
      state: connectedState(),
    });
    const prompt = makePrompt(h.bridge);
    await prompt.onRideSaved(ride());
    await until(() => prompt.currentPhase === "ask");
    q<HTMLButtonElement>(prompt, "#strava-prompt-upload").click();
    await until(() => prompt.currentPhase === "failed");
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Couldn't upload to Strava");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Can't reach the cloud");
    expect(q(prompt, "#strava-prompt-retry").textContent).toBe("Try again");
    expect(prompt.isOpen).toBe(true);

    q<HTMLButtonElement>(prompt, "#strava-prompt-retry").click();
    await until(() => prompt.currentPhase === "uploaded");
    expect(h.upload).toHaveBeenCalledTimes(2);
    q<HTMLButtonElement>(prompt, "#strava-prompt-done").click();

    h.upload.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_connected", message: "Strava isn't connected." },
      state: disconnectedState(),
    });
    await prompt.onRideSaved(ride({ id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }));
    await until(() => prompt.currentPhase === "ask");
    q<HTMLButtonElement>(prompt, "#strava-prompt-upload").click();
    await until(() => prompt.currentPhase === "failed");
    expect(prompt.modal.el.querySelector("#strava-prompt-retry")).toBeNull();
    expect(prompt.modal.el.querySelector("#strava-prompt-close")).not.toBeNull();
    prompt.handleEscape();
    expect(prompt.isOpen).toBe(false);
  });

  it("queues a second saved ride while a prompt is open and closes asking dialogs on disconnect", async () => {
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    const first = ride({ id: "11111111-1111-4111-8111-111111111111" });
    const second = ride({ id: "22222222-2222-4222-8222-222222222222", workoutName: "Second Ride" });
    await Promise.all([prompt.onRideSaved(first), prompt.onRideSaved(second)]);
    await until(() => prompt.currentPhase === "ask");
    expect(prompt.currentActivityId).toBe(first.id);
    q<HTMLButtonElement>(prompt, "#strava-prompt-skip").click();
    await until(() => prompt.currentPhase === "ask" && prompt.currentActivityId === second.id);
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Second Ride");

    h.emit(disconnectedState());
    expect(prompt.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("handles Escape for ask/result states and cleans up on dispose", async () => {
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    await prompt.onRideSaved(ride());
    await until(() => prompt.currentPhase === "ask");
    expect(prompt.handleEscape()).toBe(true);
    expect(prompt.isOpen).toBe(false);
    expect(prompt.handleEscape()).toBe(false);

    await prompt.onRideSaved(ride({ id: "33333333-3333-4333-8333-333333333333" }));
    await until(() => prompt.currentPhase === "ask");
    q<HTMLButtonElement>(prompt, "#strava-prompt-upload").click();
    await until(() => prompt.currentPhase === "uploaded");
    expect(prompt.handleEscape()).toBe(true);
    expect(prompt.isOpen).toBe(false);

    expect(h.listenerCount()).toBe(1);
    prompt.dispose();
    expect(h.listenerCount()).toBe(0);
    expect(document.querySelector("#strava-upload-modal")).toBeNull();
  });

  it("is a no-op without a bridge or with an invalid/empty activity", async () => {
    const prompt = makePrompt(null);
    await prompt.onRideSaved(ride());
    expect(prompt.isOpen).toBe(false);
    const h = makeBridge(connectedState());
    const prompt2 = makePrompt(h.bridge);
    await prompt2.onRideSaved(null);
    await prompt2.onRideSaved(ride({ id: "not-a-uuid" }));
    expect(prompt2.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();

    // Discarded/absent rides never upload under any mode.
    for (const mode of ["ask", "auto", "skip"] as const) {
      updatePreferences({ stravaPromptMode: mode });
      const h2 = makeBridge(connectedState());
      const p = makePrompt(h2.bridge);
      await p.onRideSaved(null);
      await p.onRideSaved(undefined);
      await p.onRideSaved(ride({ id: "not-a-uuid" }));
      expect(p.isOpen).toBe(false);
      expect(h2.upload).not.toHaveBeenCalled();
      p.dispose();
    }
  });

  it("auto mode uploads saved rides silently once per UUID (including Loop forever re-save)", async () => {
    updatePreferences({ stravaPromptMode: "auto" });
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    const activity = ride({ workoutName: "Auto Upload Ride" });
    await prompt.onRideSaved(activity);
    await until(() => h.upload.mock.calls.length === 1);
    await until(() => prompt.currentPhase === "closed");
    expect(h.upload).toHaveBeenCalledWith(activity.id);
    expect(prompt.isOpen).toBe(false);
    expect(document.querySelector("#strava-upload-modal")?.hasAttribute("hidden")).toBe(true);

    // Loop forever re-saves the same activity UUID: no duplicate upload/prompt.
    await prompt.onRideSaved(activity);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(prompt.isOpen).toBe(false);

    // A second distinct saved ride auto-uploads too.
    const second = ride({ id: "44444444-4444-4444-8444-444444444444" });
    await prompt.onRideSaved(second);
    await until(() => h.upload.mock.calls.length === 2);
    await until(() => prompt.currentPhase === "closed");
    expect(h.upload).toHaveBeenLastCalledWith(second.id);
    expect(prompt.isOpen).toBe(false);
  });

  it("auto mode skips uploads already uploaded/pending and treats pending as silent", async () => {
    updatePreferences({ stravaPromptMode: "auto" });
    const uploadedId = "55555555-5555-4555-8555-555555555555";
    const pendingId = "66666666-6666-4666-8666-666666666666";
    const h = makeBridge(
      connectedState({
        uploads: [
          {
            activityId: uploadedId,
            provider: "strava",
            status: "uploaded",
            attempts: 1,
            nextAttemptAt: null,
            lastError: null,
            uploadedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
          {
            activityId: pendingId,
            provider: "strava",
            status: "pending",
            attempts: 1,
            nextAttemptAt: new Date().toISOString(),
            lastError: "network",
            uploadedAt: null,
            updatedAt: new Date().toISOString(),
          },
        ],
      }),
    );
    const prompt = makePrompt(h.bridge);
    await prompt.onRideSaved(ride({ id: uploadedId }));
    await prompt.onRideSaved(ride({ id: pendingId }));
    expect(h.upload).not.toHaveBeenCalled();
    expect(prompt.isOpen).toBe(false);

    // A fresh upload that returns pending queues for retry without a dialog.
    h.upload.mockResolvedValueOnce({
      ok: true,
      state: connectedState(),
      upload: {
        activityId: "77777777-7777-4777-8777-777777777777",
        provider: "strava",
        status: "pending",
        attempts: 1,
        nextAttemptAt: new Date().toISOString(),
        lastError: "network",
        uploadedAt: null,
        updatedAt: new Date().toISOString(),
      },
      message: "Queued for Strava — we'll retry automatically if it doesn't finish.",
    });
    await prompt.onRideSaved(ride({ id: "77777777-7777-4777-8777-777777777777" }));
    await until(() => h.upload.mock.calls.length === 1);
    await until(() => prompt.currentPhase === "closed");
    expect(prompt.isOpen).toBe(false);
  });

  it("auto mode surfaces failures honestly with retry and no fake success", async () => {
    updatePreferences({ stravaPromptMode: "auto" });
    const h = makeBridge(connectedState());
    h.upload.mockResolvedValueOnce({
      ok: false,
      error: { code: "network", message: "Can't reach the cloud right now. Try again." },
      state: connectedState(),
    });
    const prompt = makePrompt(h.bridge);
    const activity = ride({ workoutName: "Auto Failure Ride" });
    await prompt.onRideSaved(activity);
    await until(() => prompt.currentPhase === "failed");
    expect(prompt.isOpen).toBe(true);
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Couldn't upload to Strava");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Auto Failure Ride");
    expect(q(prompt, "#strava-upload-body").textContent).toContain("Can't reach the cloud");
    expect(q(prompt, "#strava-prompt-retry").textContent).toBe("Try again");
    expect(h.upload).toHaveBeenCalledTimes(1);

    // Re-saving the same failed UUID does not duplicate the automatic attempt.
    await prompt.onRideSaved(activity);
    expect(h.upload).toHaveBeenCalledTimes(1);
    expect(prompt.currentPhase).toBe("failed");

    q<HTMLButtonElement>(prompt, "#strava-prompt-retry").click();
    await until(() => prompt.currentPhase === "uploaded");
    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(q(prompt, "#strava-upload-title").textContent).toBe("Uploaded to Strava");
    q<HTMLButtonElement>(prompt, "#strava-prompt-done").click();
    expect(prompt.isOpen).toBe(false);

    // A non-retryable auto failure still opens an honest failure dialog
    // without a Try again button.
    h.upload.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_configured", message: "Strava upload isn't configured in this build." },
      state: connectedState(),
    });
    await prompt.onRideSaved(ride({ id: "88888888-8888-4888-8888-888888888888" }));
    await until(() => prompt.currentPhase === "failed");
    expect(prompt.isOpen).toBe(true);
    expect(q(prompt, "#strava-upload-body").textContent).toContain(
      "Strava upload isn't configured in this build.",
    );
    expect(prompt.modal.el.querySelector("#strava-prompt-retry")).toBeNull();
    expect(prompt.modal.el.querySelector("#strava-prompt-close")).not.toBeNull();
    prompt.handleEscape();
    expect(prompt.isOpen).toBe(false);
  });

  it("skip mode never prompts or auto-uploads but leaves manual History/Account uploads untouched", async () => {
    updatePreferences({ stravaPromptMode: "skip" });
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    const activity = ride({ workoutName: "Skip Mode Ride" });
    await prompt.onRideSaved(activity);
    expect(prompt.isOpen).toBe(false);
    expect(prompt.currentPhase).toBe("closed");
    expect(h.upload).not.toHaveBeenCalled();
    expect(document.querySelector("#strava-upload-modal")?.hasAttribute("hidden")).toBe(true);

    // Same UUID and new UUIDs also stay silent; the bridge remains intact for
    // manual uploads from History/Account.
    await prompt.onRideSaved(activity);
    await prompt.onRideSaved(ride({ id: "99999999-9999-4999-8999-999999999999" }));
    expect(prompt.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();

    // Switching to ask applies to subsequent saved rides.
    updatePreferences({ stravaPromptMode: "ask" });
    const next = ride({ id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" });
    await prompt.onRideSaved(next);
    await until(() => prompt.currentPhase === "ask");
    expect(prompt.currentActivityId).toBe(next.id);
    q<HTMLButtonElement>(prompt, "#strava-prompt-skip").click();
    expect(prompt.isOpen).toBe(false);
  });

  it("applies live preference changes sensibly to an open prompt and queued rides", async () => {
    const h = makeBridge(connectedState());
    const prompt = makePrompt(h.bridge);
    const first = ride({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    const second = ride({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" });
    await Promise.all([prompt.onRideSaved(first), prompt.onRideSaved(second)]);
    await until(() => prompt.currentPhase === "ask");

    // ask → skip: close the open ask without uploading or prompting queued rides.
    updatePreferences({ stravaPromptMode: "skip" });
    expect(prompt.isOpen).toBe(false);
    expect(h.upload).not.toHaveBeenCalled();

    // ask → auto: an open prompt switches to silent automatic upload, and the
    // queued saved ride follows the new mode too.
    updatePreferences({ stravaPromptMode: "ask" });
    const third = ride({ id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1" });
    const fourth = ride({ id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd2" });
    await prompt.onRideSaved(third);
    await prompt.onRideSaved(fourth);
    await until(() => prompt.currentPhase === "ask");
    updatePreferences({ stravaPromptMode: "auto" });
    await until(() => h.upload.mock.calls.length === 2);
    await until(() => prompt.currentPhase === "closed");
    expect(h.upload.mock.calls.map((call) => call[0])).toEqual([third.id, fourth.id]);
    expect(prompt.isOpen).toBe(false);
  });
});
