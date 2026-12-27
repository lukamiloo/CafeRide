// Pure Friends/leaderboard/privacy model + shared social contract validators.
import { describe, expect, it } from "vitest";
import {
  LEADERBOARD_METRICS,
  LEADERBOARD_PERIODS,
  normalizeFriendHandleInput,
  normalizeFriendIdInput,
  normalizeLeaderboardInput,
  normalizeRespondRequestInput,
  normalizeSendRequestInput,
  normalizeUserIdInput,
  emptySocialSnapshot,
  cloneLeaderboardSnapshot,
  cloneSocialSnapshot,
} from "../../../desktop/electron/social-contract";
import {
  emptyLeaderboardCopy,
  formatLeaderboardValue,
  friendHandle,
  friendInitials,
  friendSinceLabel,
  leaderboardMetricLabel,
  leaderboardPeriodLabel,
  leaderboardPrivacyNotice,
  leaderboardRankLabel,
  normalizeFriendHandle,
  privacyVisibilityLabel,
  socialErrorMessage,
  socialUpdatedLabel,
  visibilityDescription,
  visibilityLabel,
} from "../../src/screens/friends/model";

describe("social contract validators", () => {
  it("normalizes friend handles case-insensitively with trim and @ stripping", () => {
    expect(normalizeFriendHandleInput("  @BoB_Ride  ")).toEqual({ ok: true, value: "bob_ride" });
    expect(normalizeFriendHandle("Bob_Ride")).toEqual({ ok: true, handle: "bob_ride" });
    expect(normalizeFriendHandleInput("")).toMatchObject({ ok: false });
    expect(normalizeFriendHandleInput("ab")).toMatchObject({ ok: false });
    expect(normalizeFriendHandleInput("bad handle")).toMatchObject({ ok: false });
    expect(normalizeFriendHandleInput(42)).toMatchObject({ ok: false });
  });

  it("validates action payloads strictly and lowercases UUIDs", () => {
    const uuid = "11111111-1111-4111-8111-AB1111111111";
    expect(normalizeSendRequestInput({ handle: "@Alice" })).toEqual({
      ok: true,
      value: "alice",
    });
    expect(normalizeSendRequestInput(null)).toMatchObject({ ok: false });
    expect(normalizeRespondRequestInput({ friendshipId: uuid, accept: true })).toEqual({
      ok: true,
      value: { friendshipId: uuid.toLowerCase(), accept: true },
    });
    expect(normalizeRespondRequestInput({ friendshipId: uuid, accept: "yes" })).toMatchObject({
      ok: false,
    });
    expect(normalizeRespondRequestInput({ friendshipId: "nope", accept: true })).toMatchObject({
      ok: false,
    });
    expect(normalizeFriendIdInput({ friendshipId: uuid })).toEqual({
      ok: true,
      value: { friendshipId: uuid.toLowerCase() },
    });
    expect(normalizeUserIdInput({ userId: uuid })).toEqual({
      ok: true,
      value: { userId: uuid.toLowerCase() },
    });
    expect(normalizeUserIdInput({ userId: "not-a-uuid" })).toMatchObject({ ok: false });
    expect(normalizeUserIdInput("nope")).toMatchObject({ ok: false });
  });

  it("allows only supported leaderboard metrics and periods", () => {
    expect(LEADERBOARD_METRICS).toEqual([
      "distance_m",
      "duration_s",
      "elevation_gain_m",
      "tss_load",
      "rides",
    ]);
    expect(LEADERBOARD_PERIODS).toEqual(["weekly", "monthly", "all_time"]);
    for (const metric of LEADERBOARD_METRICS) {
      for (const period of LEADERBOARD_PERIODS) {
        expect(normalizeLeaderboardInput({ metric, period })).toEqual({
          ok: true,
          value: { metric, period },
        });
      }
    }
    expect(normalizeLeaderboardInput({ metric: "calories", period: "weekly" })).toMatchObject({
      ok: false,
    });
    expect(normalizeLeaderboardInput({ metric: "distance_m", period: "daily" })).toMatchObject({
      ok: false,
    });
    expect(normalizeLeaderboardInput(null)).toMatchObject({ ok: false });
  });

  it("clones snapshots defensively", () => {
    const base = emptySocialSnapshot({ configured: true, signedIn: true });
    expect(base).toMatchObject({ friends: [], incomingRequests: [], blocked: [] });
    const copy = cloneSocialSnapshot(base);
    copy.friends.push({
      friendshipId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      handle: "a",
      displayName: "A",
      avatarKey: null,
      friendsSince: null,
    });
    expect(base.friends).toEqual([]);
    const lb = cloneLeaderboardSnapshot({
      metric: "rides",
      period: "weekly",
      fetchedAt: null,
      rows: [
        {
          rank: 1,
          userId: "22222222-2222-4222-8222-222222222222",
          handle: "a",
          displayName: "A",
          avatarKey: null,
          value: 1,
          isSelf: false,
        },
      ],
    });
    expect(lb.rows).toHaveLength(1);
  });
});

describe("friends display helpers", () => {
  it("derives initials, handles and friend-since labels", () => {
    expect(friendInitials("Bob Rider", "bob")).toBe("BR");
    expect(friendInitials("", "alice_k")).toBe("AL");
    expect(friendInitials("   ", "Zoe")).toBe("ZO");
    expect(friendHandle("bob_ride")).toBe("@bob_ride");
    expect(friendHandle("@bob_ride")).toBe("@bob_ride");
    expect(friendSinceLabel("2026-12-20T10:00:00.000Z")).toBe("Friends since Dec 20, 2026");
    expect(friendSinceLabel(null)).toBe("");
    expect(friendSinceLabel("not-a-date")).toBe("");
  });

  it("formats every leaderboard metric unit-aware in metric and imperial", () => {
    expect(formatLeaderboardValue("distance_m", 12400, "metric")).toBe("12.4 km");
    expect(formatLeaderboardValue("distance_m", 12400, "imperial")).toBe("7.7 mi");
    expect(formatLeaderboardValue("duration_s", 0, "metric")).toBe("0m");
    expect(formatLeaderboardValue("duration_s", 45, "metric")).toBe("45s");
    expect(formatLeaderboardValue("duration_s", 2700, "metric")).toBe("45m");
    expect(formatLeaderboardValue("duration_s", 7500, "metric")).toBe("2h 05m");
    expect(formatLeaderboardValue("elevation_gain_m", 1234, "metric")).toBe("1,234 m");
    expect(formatLeaderboardValue("elevation_gain_m", 1234, "imperial")).toBe("4,049 ft");
    expect(formatLeaderboardValue("tss_load", 123.4, "metric")).toBe("123 TSS");
    expect(formatLeaderboardValue("rides", 1, "metric")).toBe("1 ride");
    expect(formatLeaderboardValue("rides", 12, "metric")).toBe("12 rides");
    expect(formatLeaderboardValue("rides", Number.NaN, "metric")).toBe("0 rides");
  });

  it("labels metrics, periods, ranks and visibility", () => {
    expect(leaderboardMetricLabel("distance_m")).toBe("Distance");
    expect(leaderboardMetricLabel("duration_s")).toBe("Time");
    expect(leaderboardMetricLabel("elevation_gain_m")).toBe("Elevation");
    expect(leaderboardMetricLabel("tss_load")).toBe("Training load");
    expect(leaderboardMetricLabel("rides")).toBe("Rides");
    expect(leaderboardPeriodLabel("weekly")).toBe("Weekly");
    expect(leaderboardPeriodLabel("monthly")).toBe("Monthly");
    expect(leaderboardPeriodLabel("all_time")).toBe("All-time");
    expect(leaderboardRankLabel(1)).toBe("#1");
    expect(leaderboardRankLabel(2.9)).toBe("#2");
    expect(visibilityLabel("friends")).toBe("Friends");
    expect(visibilityLabel("private")).toBe("Private");
    expect(visibilityLabel("public")).toBe("Public");
    expect(visibilityDescription("private")).toContain("Only you");
    expect(visibilityDescription("public")).toContain("Any signed-in");
    expect(privacyVisibilityLabel("friends")).toContain("accepted friends");
  });

  it("builds privacy-aware leaderboard notices and empty copy", () => {
    expect(
      leaderboardPrivacyNotice({ visibility: "friends", leaderboardOptOut: false }),
    ).toBeNull();
    expect(
      leaderboardPrivacyNotice({ visibility: "friends", leaderboardOptOut: true }),
    ).toContain("opted out");
    expect(
      leaderboardPrivacyNotice({ visibility: "private", leaderboardOptOut: false }),
    ).toContain("private");
    expect(
      leaderboardPrivacyNotice({ visibility: "private", leaderboardOptOut: true }),
    ).toContain("opted out");
    expect(emptyLeaderboardCopy({ visibility: "friends", leaderboardOptOut: false }).body).toContain(
      "Add a friend",
    );
    expect(emptyLeaderboardCopy({ visibility: "friends", leaderboardOptOut: true }).body).toContain(
      "opted out",
    );
    expect(emptyLeaderboardCopy({ visibility: "private", leaderboardOptOut: false }).body).toContain(
      "private",
    );
  });

  it("formats relative cache timestamps and safe error fallbacks", () => {
    const now = Date.parse("2026-12-27T12:10:00.000Z");
    expect(socialUpdatedLabel(null, now)).toBe("");
    expect(socialUpdatedLabel("2026-12-27T12:09:45.000Z", now)).toBe("Updated just now");
    expect(socialUpdatedLabel("2026-12-27T12:05:00.000Z", now)).toBe("Updated 5 min ago");
    expect(socialUpdatedLabel("2026-12-27T10:10:00.000Z", now)).toBe("Updated 2 hr ago");
    expect(socialUpdatedLabel("2026-12-25T12:00:00.000Z", now)).toBe("Updated 2 days ago");
    expect(socialErrorMessage(null)).toBe("Something went wrong. Try again.");
    expect(socialErrorMessage({ code: "unknown", message: "  Nope  " })).toBe("Nope");
  });
});
