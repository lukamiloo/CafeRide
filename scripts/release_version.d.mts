export type PrereleaseChannel = "alpha" | "beta" | "rc";
export type ReleaseKind =
  | "patch"
  | "minor"
  | "major"
  | "stable"
  | PrereleaseChannel;

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: { channel: PrereleaseChannel; number: number } | null;
}

export interface WorkspaceVersionCheck {
  ok: boolean;
  version: string | null;
  errors: string[];
  manifests: string[];
}

export function parseSemver(value: unknown): ParsedSemver | null;
export function formatSemver(parsed: ParsedSemver): string;
export function nextVersion(
  current: string,
  kind: ReleaseKind | string,
  options?: { core?: string },
): string;
export function workspaceManifestPaths(root: string): string[];
export function checkWorkspaceVersions(root: string): WorkspaceVersionCheck;
export function checkTagMatchesVersion(version: string, tag: string): string | null;
