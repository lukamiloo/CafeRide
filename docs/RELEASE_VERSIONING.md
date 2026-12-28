# Release numbering and versioning

This document defines CafeRide’s release numbering system. Use it together with
[`RELEASE_BUILD_CREATION.md`](RELEASE_BUILD_CREATION.md) and
[`BRANCHING_AND_RELEASES.md`](BRANCHING_AND_RELEASES.md).

## Format

CafeRide uses **Semantic Versioning 2.0.0** with a leading `v` only on Git tags:

```text
MAJOR.MINOR.PATCH[-alpha.N|-beta.N|-rc.N]
vMAJOR.MINOR.PATCH[-alpha.N|-beta.N|-rc.N]
```

Examples:

| Version | Tag | Meaning |
| --- | --- | --- |
| `0.1.0` | `v0.1.0` | Current first alpha/beta baseline. |
| `0.2.0-beta.1` | `v0.2.0-beta.1` | First beta for the 0.2.0 release. |
| `0.2.0-rc.1` | `v0.2.0-rc.1` | Release candidate for 0.2.0. |
| `0.2.0` | `v0.2.0` | Stable 0.2.0 release. |
| `0.2.1` | `v0.2.1` | Patch/hotfix on 0.2.x. |

Rules:

- No leading `v` in `package.json`; no leading zeros in numeric parts.
- Only the prerelease channels `-alpha.N`, `-beta.N` and `-rc.N` are used.
- No build metadata (`+...`) in release versions/tags.
- Prerelease precedence is `alpha` < `beta` < `rc` < stable, and within a
  channel `.N` increases numerically (`beta.1` → `beta.2`).
- A published version/tag is immutable: never re-tag, move or overwrite an
  existing release. Fixes get a new patch/prerelease version.

## Version increments

### `0.x` pre-1.0 policy (current)

While the app is pre-1.0:

- **MINOR (`0.MINOR.0`)** — the next public feature/UX release batch, including
  any breaking changes. Example: `0.1.0` → `0.2.0`.
- **PATCH (`0.MINOR.PATCH`)** — bug fixes, hotfixes and small maintenance updates
  that do not add a new feature release. Example: `0.2.0` → `0.2.1`.
- **MAJOR** stays `0`; bump to **`1.0.0`** when the app, local storage/cloud
  contracts and release process are ready for post-1.0 compatibility promises.

### `1.0.0` and later

- **MAJOR** — incompatible changes.
- **MINOR** — backwards-compatible features.
- **PATCH** — backwards-compatible fixes.

### Hotfix versioning

A hotfix branched from `main` increments the **next patch** after the highest
stable release on `main` (for example, `v0.2.0` → `v0.2.1`). After the hotfix PR
merges, tag the new patch version and back-merge the fix to `staging`/`release`
as documented in `BRANCHING_AND_RELEASES.md`.

## Version branches and prereleases

Actual user releases are prepared on a short-lived version branch cut from
`release`:

```sh
git switch release
git pull --ff-only origin release
git switch -c release/v0.2.0
```

- The branch name uses the **target stable core version** (`release/vX.Y.Z`).
- Use exact version metadata while validating prereleases:
  - `0.2.0-beta.1` → build/tag `v0.2.0-beta.1`
  - `0.2.0-beta.2` → `v0.2.0-beta.2`
  - `0.2.0-rc.1` → `v0.2.0-rc.1`
  - final approval → version `0.2.0`, PR to `main`, tag `v0.2.0`
- A stable release never reuses a prerelease tag or number; prerelease builds
  are GitHub prereleases (the tag contains `-`) and are not the final `main`
  release tag.
- Keep version-specific fixes on the version branch and port them back to
  `staging` and `release` when needed.

## Version source of truth

Every workspace package carries the same version:

- `package.json` (root)
- `clients/desktop/package.json`
- `clients/renderer/package.json`
- `packages/core/package.json`
- and any additional `packages/*` / `clients/*` package manifests
- matching workspace versions in `package-lock.json`

After editing versions, refresh the lockfile without changing dependency ranges:

```sh
npm install --package-lock-only
```

Electron-builder artifact names use the `clients/desktop/package.json` version,
so the package version must match the tag exactly (without the `v`). Example:
version `0.2.0` produces `CafeRide-0.2.0.AppImage`,
`caferide-desktop_0.2.0_amd64.deb` and `CafeRide-0.2.0.dmg`.

## Helper commands

The repository includes a release version helper and root scripts:

```sh
# Validate all workspace package.json + package-lock versions and SemVer format
npm run release:version:check

# Validate a tag's version matches package metadata (used by release builds)
node scripts/release_version.mjs check --tag v0.2.0

# Compute next versions (prints only the resulting version)
npm run release:version:next -- minor          # 0.1.0 -> 0.2.0
npm run release:version:next -- patch          # 0.2.0 -> 0.2.1
node scripts/release_version.mjs next beta --core 0.2.0   # 0.2.0-beta.1
# once the package version is 0.2.0-beta.1:
npm run release:version:next -- beta           # 0.2.0-beta.1 -> 0.2.0-beta.2
node scripts/release_version.mjs next rc       # 0.2.0-beta.2 -> 0.2.0-rc.1
npm run release:version:next -- stable         # 0.2.0-rc.1 -> 0.2.0
```

`npm run release:version:check` also runs in CI, and `Release Builds` verifies
that a `v*` tag matches the workspace version before packaging. Do not hand-edit
generated artifacts or move tags; fix the metadata and re-tag a new version.
