// @vitest-environment jsdom
// Free Ride ERG pod SIM status: honest backend-confirmed grade label plus the
// active trainer-difficulty percentage when it scales away from the route grade.
import { afterEach, describe, expect, it } from "vitest";
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  TRAINER_MODE_SIM,
  type TrainerState,
} from "@caferide/core";
import type { TrainerClient } from "../../src/app/trainer-client";
import { ErgPodView, formatSimGrade, formatSimStatus } from "../../src/screens/ride/erg-pod-view";

const views: ErgPodView[] = [];

afterEach(() => {
  while (views.length > 0) views.pop()?.dispose();
  document.body.innerHTML = "";
});

function trainerState(overrides: Partial<TrainerState> = {}): TrainerState {
  return {
    mode: TRAINER_MODE_OFF,
    targetW: 0,
    controlState: TRAINER_CONTROL_ACQUIRED,
    simGradeCentiPct: 0,
    ...overrides,
  };
}

function mountPod(): ErgPodView {
  const pod = new ErgPodView({} as TrainerClient);
  views.push(pod);
  document.body.appendChild(pod.el);
  return pod;
}

function statusText(pod: ErgPodView): string {
  return pod.el.querySelector("#erg-status")?.textContent ?? "";
}

describe("ERG pod SIM status", () => {
  it("formats signed one-decimal grades", () => {
    expect(formatSimGrade(390)).toBe("+3.9%");
    expect(formatSimGrade(-250)).toBe("-2.5%");
    expect(formatSimGrade(0)).toBe("0.0%");
  });

  it("keeps the plain label at 100% and appends difficulty when scaled", () => {
    expect(formatSimStatus(390, 100)).toBe("SIM · +3.9%");
    expect(formatSimStatus(390)).toBe("SIM · +3.9%");
    expect(formatSimStatus(195, 50)).toBe("SIM · +1.9% (50% difficulty)");
    expect(formatSimStatus(2000, 150)).toBe("SIM · +20.0% (150% difficulty)");
    // Persistent difficulty values are clamped into the supported 50..150 range.
    expect(formatSimStatus(390, 999)).toBe("SIM · +3.9% (150% difficulty)");
  });

  it("shows the backend-confirmed SIM grade and updates the difficulty suffix live", () => {
    const pod = mountPod();
    pod.update({
      connected: true,
      sourceConnected: true,
      trainerState: trainerState({
        mode: TRAINER_MODE_SIM,
        simGradeCentiPct: 390,
      }),
    });
    expect(statusText(pod)).toBe("SIM · +3.9%");

    pod.setTrainerDifficultyPct(50);
    expect(statusText(pod)).toBe("SIM · +3.9% (50% difficulty)");

    // Backend echoes the scaled grade actually sent.
    pod.update({
      connected: true,
      sourceConnected: true,
      trainerState: trainerState({
        mode: TRAINER_MODE_SIM,
        simGradeCentiPct: 195,
      }),
    });
    expect(statusText(pod)).toBe("SIM · +1.9% (50% difficulty)");

    // ERG status keeps priority over the SIM label.
    pod.update({
      connected: true,
      sourceConnected: true,
      trainerState: trainerState({
        mode: TRAINER_MODE_ERG,
        targetW: 180,
        simGradeCentiPct: 195,
      }),
    });
    expect(statusText(pod)).toBe("ERG on · 180 W");
  });
});
