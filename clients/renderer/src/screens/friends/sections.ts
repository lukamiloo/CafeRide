// Friends screen section registry: Friends & requests, Leaderboards, Privacy.
export type FriendsSectionId = "friends" | "leaderboards" | "privacy";

export interface FriendsSection {
  id: FriendsSectionId;
  title: string;
  hint: string;
}

export const FRIENDS_SECTIONS: readonly FriendsSection[] = [
  { id: "friends", title: "Friends", hint: "Requests & blocks" },
  { id: "leaderboards", title: "Leaderboards", hint: "Friends only" },
  { id: "privacy", title: "Privacy", hint: "Sharing & opt-out" },
];

export const DEFAULT_FRIENDS_SECTION: FriendsSectionId = "friends";

export function isFriendsSectionId(value: unknown): value is FriendsSectionId {
  return (
    typeof value === "string" &&
    FRIENDS_SECTIONS.some((section) => section.id === value)
  );
}
