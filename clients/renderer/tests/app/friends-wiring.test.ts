// Static contracts for Step 8 Friends + leaderboards + privacy: main-only
// Supabase/RPC boundary, sandbox-safe preload channels, Home fifth card,
// Friends screen/tabs/CSS motion rules and the additive cloud migration.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");
const repoFile = (relative: string): string =>
  readFileSync(path.resolve(here, "../../../..", relative), "utf8");

const preloadTs = repoFile("clients/desktop/electron/preload.ts");
const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
const desktopMainTs = repoFile("clients/desktop/electron/main.ts");
const localStoreTs = repoFile("clients/desktop/electron/local-store.ts");
const socialRuntimeTs = repoFile("clients/desktop/electron/social-runtime.ts");
const socialServiceTs = repoFile("clients/desktop/electron/social-service.ts");
const socialClientTs = repoFile("clients/desktop/electron/social-client.ts");
const socialContractTs = repoFile("clients/desktop/electron/social-contract.ts");
const syncRuntimeTs = repoFile("clients/desktop/electron/sync-runtime.ts");
const syncServiceTs = repoFile("clients/desktop/electron/sync-service.ts");
const migrationTs = repoFile("supabase/migrations/0004_social_blocks.sql");
const rlsTestTs = repoFile("supabase/tests/rls_test.sql");

describe("social IPC boundary and main-process ownership", () => {
  it("exposes a typed sandbox-safe social bridge with literal channels and no secrets", () => {
    for (const [name, channel] of [
      ["GET_STATE", "social:get-state"],
      ["REFRESH", "social:refresh"],
      ["GET_LEADERBOARD", "social:get-leaderboard"],
      ["REFRESH_LEADERBOARD", "social:refresh-leaderboard"],
      ["SEND_REQUEST", "social:send-request"],
      ["RESPOND_REQUEST", "social:respond-request"],
      ["REMOVE_FRIEND", "social:remove-friend"],
      ["BLOCK_USER", "social:block-user"],
      ["UNBLOCK_USER", "social:unblock-user"],
      ["CHANGED", "social:changed"],
    ] as const) {
      expect(preloadTs).toContain(`const CH_SOCIAL_${name}: SocialChannel = "${channel}";`);
    }
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_SOCIAL_GET_STATE)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_SOCIAL_REFRESH_LEADERBOARD, input)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_SOCIAL_RESPOND_REQUEST, input)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_SOCIAL_UNBLOCK_USER, input)");
    expect(preloadTs).toContain("ipcRenderer.removeListener(CH_SOCIAL_CHANGED, listener)");
    expect(preloadTs).toContain("social,\n  strava,\n};");
    expect(preloadTs).not.toMatch(/service_role|SERVICE_ROLE|safeStorage|refresh_token/);
    expect(hudContractTs).toContain("social: CaferideSocialBridge;");
    expect(socialContractTs).toContain("export const SOCIAL_CHANNELS");
    expect(socialContractTs).toContain("export interface CaferideSocialBridge");
    expect(socialContractTs).toContain("interface LeaderboardSnapshot");
    expect(socialContractTs).toContain("normalizeLeaderboardInput");
    expect(socialRuntimeTs).toContain("ipcMain.handle(SOCIAL_CHANNELS.getState");
    expect(socialRuntimeTs).toContain("ipcMain.handle(SOCIAL_CHANNELS.refreshLeaderboard");
    expect(socialRuntimeTs).toContain("options.authService.getCloudClient()");
    expect(socialServiceTs).not.toMatch(/from ["']electron["']/);
    expect(socialServiceTs).not.toMatch(/access_token|refresh_token|anonKey|anon_key/);
    expect(socialClientTs).not.toMatch(/access_token|refresh_token|anonKey|anon_key/);
    expect(socialClientTs).toContain('.rpc("list_friends")');
    expect(socialClientTs).toContain('.rpc("list_friend_requests")');
    expect(socialClientTs).toContain('.rpc("list_blocked_users")');
    expect(socialClientTs).toContain('.rpc("send_friend_request", { p_handle: handle })');
    expect(socialClientTs).toContain('.rpc("respond_friend_request"');
    expect(socialClientTs).toContain('.rpc("remove_friend"');
    expect(socialClientTs).toContain('.rpc("block_user"');
    expect(socialClientTs).toContain('.rpc("unblock_user"');
    expect(socialClientTs).toContain('.rpc("friend_leaderboard"');
  });

  it("wires social runtime, profile invalidation, viewer/auth changes and cleanup in main only", () => {
    expect(desktopMainTs).toContain("registerSocialIpc({");
    expect(desktopMainTs).toContain("socialRuntime?.handleAuthState(state)");
    expect(desktopMainTs).toContain("socialRuntime?.notifyProfileChanged()");
    expect(desktopMainTs).toContain("socialRuntime?.dispose()");
    expect(desktopMainTs).toContain("onChange: broadcastSocialChange");
    expect(desktopMainTs).toContain("onProfileUploaded: () =>");
    expect(desktopMainTs).toContain("SOCIAL_CHANNELS.changed");
    expect(syncRuntimeTs).toContain("onProfileUploaded: () => options.onProfileUploaded?.()");
    expect(syncServiceTs).toContain("onProfileUploaded?: () => void");
    expect(syncServiceTs).toContain("this.onProfileUploaded?.()");
    expect(localStoreTs).toContain('name: "social_cache"');
    expect(localStoreTs).toContain("CREATE TABLE friends_cache");
    expect(localStoreTs).toContain("CREATE TABLE friend_requests_cache");
    expect(localStoreTs).toContain("CREATE TABLE blocked_users_cache");
    expect(localStoreTs).toContain("CREATE TABLE leaderboard_cache");
    expect(localStoreTs).toContain("replaceSocialLists");
    expect(localStoreTs).toContain("replaceLeaderboardCache");
    expect(localStoreTs).toContain("invalidateLeaderboards");
  });
});

describe("cloud migration + RLS tests", () => {
  it("ships the additive 0004 social helper migration with grants and safe projections", () => {
    expect(migrationTs).toContain("drop function if exists public.list_friends();");
    expect(migrationTs).toContain("friendship_id uuid");
    expect(migrationTs).toContain("create or replace function public.list_blocked_users()");
    expect(migrationTs).toContain("b.blocker_id = auth.uid()");
    expect(migrationTs).toContain("revoke all on function public.list_friends() from public, anon;");
    expect(migrationTs).toContain("grant execute on function public.list_friends() to authenticated;");
    expect(migrationTs).toContain("revoke all on function public.list_blocked_users() from public, anon;");
    expect(migrationTs).toContain("grant execute on function public.list_blocked_users() to authenticated;");
    expect(rlsTestTs).toContain("anon cannot execute list_blocked_users");
    expect(rlsTestTs).toContain("blocked-user list exposes the safe handle projection");
    expect(rlsTestTs).toContain("blocked rider does not see bob''s block in her blocked list");
  });
});

describe("renderer Friends screen, Home fifth card and boundaries", () => {
  it("keeps the renderer free of Supabase/tokens and uses only narrow typed bridges", () => {
    const rendererPkg = JSON.parse(repoFile("clients/renderer/package.json")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(rendererPkg.dependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    expect(rendererPkg.devDependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    const bridge = rendererSrc("app/social-bridge.ts");
    expect(bridge).toContain("window.caferide?.social ?? null");
    const files = [
      "screens/friends.ts",
      "screens/friends/friends-list-view.ts",
      "screens/friends/leaderboard-view.ts",
      "screens/friends/privacy-view.ts",
      "screens/friends/model.ts",
    ];
    for (const file of files) {
      const source = rendererSrc(file);
      expect(source, file).not.toMatch(
        /@supabase|safeStorage|ipcRenderer|refresh_token|access_token|service_role/i,
      );
      expect(source, file).not.toMatch(/\bfetch\(/);
    }
    const list = rendererSrc("screens/friends/friends-list-view.ts");
    const leaderboard = rendererSrc("screens/friends/leaderboard-view.ts");
    const privacy = rendererSrc("screens/friends/privacy-view.ts");
    expect(list).toContain("localSocialBridge()");
    expect(list).toContain("localAuthBridge()");
    expect(list).toContain('data-friends-action="refresh"');
    expect(list).toContain('data-friends-action="retry"');
    expect(list).toContain('"block-confirm"');
    expect(list).toContain('"unblock"');
    expect(list).toContain('role="alert"');
    expect(list).toContain('aria-busy');
    // User content is written with textContent / DOM nodes, not innerHTML.
    expect(list).toContain("textContent");
    expect(leaderboard).toContain("refreshLeaderboard(input)");
    expect(leaderboard).toContain("data-leaderboard-metric");
    expect(leaderboard).toContain("data-leaderboard-period");
    expect(leaderboard).toContain("leaderboardPrivacyNotice");
    expect(leaderboard).toContain("onPreferencesChange(");
    expect(privacy).toContain("ProfileSyncStrip");
    expect(privacy).toContain("updatePreferences(patch)");
    expect(privacy).toContain("this.profileBridge.save(patch)");
    expect(privacy).toContain("this.syncBridge.syncNow()");
    expect(privacy).toContain("data-privacy-visibility");
    expect(privacy).toContain("#privacy-leaderboard");
    expect(privacy).toContain("dataset.privacyUnblock");
  });

  it("adds Friends as the fifth Home card in the centered second row and routes it", () => {
    const homeTs = rendererSrc("screens/home.ts");
    const homeCss = rendererSrc("styles/home.css");
    const routerTs = rendererSrc("app/router.ts");
    const mainTs = rendererSrc("main.ts");
    const screens = [...homeTs.matchAll(/class="home-card[^"]*"[^>]*data-screen="([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(screens).toEqual(["ride", "workouts", "bike-locker", "settings", "friends"]);
    expect(homeTs).toContain('<span class="card-title">Friends</span>');
    expect(homeTs).toContain("Friends &amp; leaderboards");
    expect(homeTs).toContain("ICON_FRIENDS");
    expect(homeCss).toContain(".home-card:nth-child(5) { --card-tint: #c4a3ff; }");
    expect(homeCss).toContain(".home-card:nth-child(5) { grid-column: 4 / span 2; }");
    expect(homeCss).toContain("grid-template-columns: repeat(6, minmax(0, 1fr));");
    expect(routerTs).toContain('"home" | "ride" | "workouts" | "settings" | "bike-locker" | "friends"');
    expect(mainTs).toContain('import "./styles/friends.css";');
    expect(mainTs).toContain('import { FriendsScreen } from "./screens/friends";');
    expect(mainTs).toContain("const friendsScreen = new FriendsScreen();");
    expect(mainTs).toContain("friendsScreen.el,");
    expect(mainTs).toContain("friends: friendsScreen,");
  });

  it("ships the Friends shell with accessible tabs, keyboard navigation, focus refresh and reduced motion", () => {
    const shell = rendererSrc("screens/friends.ts");
    const sections = rendererSrc("screens/friends/sections.ts");
    const css = rendererSrc("styles/friends.css");
    expect(sections).toContain('{ id: "friends", title: "Friends", hint: "Requests & blocks" }');
    expect(sections).toContain('{ id: "leaderboards", title: "Leaderboards", hint: "Friends only" }');
    expect(sections).toContain('{ id: "privacy", title: "Privacy", hint: "Sharing & opt-out" }');
    expect(shell).toContain('this.el.id = "screen-friends"');
    expect(shell).toContain("FRIENDS_SECTIONS.map(");
    expect(shell).toContain('role="tablist"');
    expect(shell).toContain('role="tabpanel"');
    expect(shell).toContain('aria-selected=');
    expect(shell).toContain('ev.key === "ArrowRight"');
    expect(shell).toContain('ev.key === "Home"');
    expect(shell).toContain("this.tabButtons[next]?.focus()");
    expect(shell).toContain("if (isFriendsSectionId(id)) this.setSection(id)");
    expect(shell).toContain("window.addEventListener(\"focus\", this.onWindowFocus)");
    expect(shell).toContain("new FriendsListView()");
    expect(shell).toContain("new LeaderboardView(");
    expect(shell).toContain("new PrivacyView()");
    expect(shell).toContain("data-friends-auth-pill");
    expect(shell).not.toMatch(/@supabase|access_token|refresh_token|safeStorage/);
    expect(css).toContain(".screen-friends");
    expect(css).toContain(".friends-tabs");
    expect(css).toContain(".leaderboard-row.is-self");
    expect(css).toContain("@media (max-width: 680px)");
    expect(css).toContain("@media (max-width: 420px)");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(".friends-panel { animation: none; }");
  });
});
