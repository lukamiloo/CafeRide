// Bike Locker section registry. Only implemented sections are listed here so
// the shell never renders dead or disabled tabs. Appearance (and anything
// later) slots in as a new entry plus its own view class/panel.
export type LockerSectionId = "history" | "rider" | "gear" | "appearance" | "account";

export interface LockerSection {
  id: LockerSectionId;
  title: string;
  hint: string;
}

export const LOCKER_SECTIONS: readonly LockerSection[] = [
  { id: "history", title: "History", hint: "Rides & progress" },
  { id: "rider", title: "Rider", hint: "Profile, FTP & units" },
  { id: "gear", title: "Gear", hint: "Bikes, mileage & defaults" },
  { id: "appearance", title: "Appearance", hint: "Rider & bike colours" },
  { id: "account", title: "Account", hint: "Sign in & cloud sync" },
];

// First open lands on History; the active section is kept in memory so leaving
// the screen and coming back restores the last viewed section.
export const DEFAULT_LOCKER_SECTION: LockerSectionId = "history";

export function isLockerSectionId(value: unknown): value is LockerSectionId {
  return (
    typeof value === "string" &&
    LOCKER_SECTIONS.some((section) => section.id === value)
  );
}
