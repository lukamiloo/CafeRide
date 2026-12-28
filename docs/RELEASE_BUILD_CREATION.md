# Creating a release build for `main`

This is the hands-on checklist for promoting a validated release to `main`,
building its installers and publishing the GitHub Release. It follows
[`RELEASE_VERSIONING.md`](RELEASE_VERSIONING.md),
[`BRANCHING_AND_RELEASES.md`](BRANCHING_AND_RELEASES.md) and
[`PACKAGING.md`](PACKAGING.md).

## Release numbering quick reference

CafeRide uses SemVer 2.0.0: `MAJOR.MINOR.PATCH[-alpha.N|-beta.N|-rc.N]` with
tags `v<version>` (e.g. `v0.2.0-beta.1`, `v0.2.0`). While pre-1.0 (`0.x`),
bump MINOR for a feature/UX release batch (`0.1.0` → `0.2.0`) and PATCH for
fixes/hotfixes (`0.2.0` → `0.2.1`); all workspace `package.json` files and
`package-lock.json` must carry the same version. See
[`RELEASE_VERSIONING.md`](RELEASE_VERSIONING.md) for prerelease ordering,
branch naming, hotfix rules and examples.

## 1. Get `release` current

Wait for `staging` work to be promoted to `release` and make sure the `release` CI
run is green. Only the human maintainer pushes branches/tags; a PR targeting
`release`/`main` must be used because direct pushes are locked.

```sh
git fetch origin
git switch release
git pull --ff-only origin release
git log --oneline -3
```

## 2. Cut a version release branch from `release`

Choose the release version (for example `v0.1.0` or `v0.2.0`) and branch from
`release`. Do **not** tag yet.

```sh
git switch -c release/v0.1.0
```

### Version metadata

Choose the version using [`RELEASE_VERSIONING.md`](RELEASE_VERSIONING.md)
(examples: `npm run release:version:next -- minor` for `0.1.0 -> 0.2.0`,
`node scripts/release_version.mjs next beta --core 0.2.0` for
`0.2.0-beta.1`, `npm run release:version:next -- beta` to advance a beta,
`npm run release:version:next -- rc`, then `-- stable`).

Make sure package versions match the release tag before building. Upgrade the
version in every workspace `package.json` file that carries it (currently root
`package.json`, `clients/desktop/package.json`, `clients/renderer/package.json`,
`packages/core/package.json`, and any additional workspace packages) and refresh
the lockfile without installing new dependencies:

```sh
npm install --package-lock-only
npm run release:version:check
```

Confirm a candidate tag matches before pushing any tag:

```sh
node scripts/release_version.mjs check --tag v0.2.0
```

Commit version bumps with the standard 3-sentence commit format:

```sh
git add <version-files>
git commit -m "Bump version to 0.2.0" -m "Update the app version metadata for the release. This keeps packaged artifact names and version reporting aligned with the release tag. Verified with npm install --package-lock-only and package builds."
```

If the version is already correct (`0.1.0`), no bump commit is needed. Push the
version branch:

```sh
git push -u origin release/v0.1.0
```

## 3. Validate the release candidate

Run the standard local checks:

```sh
cd clients/renderer
npx tsc --noEmit && npm test && npm run build

cd ../desktop
npm run build

cd ../..
npm run protocol:check
```

Optionally build local installers:

```sh
./scripts/build.sh
# or: npm run package:linux   (Linux AppImage + .deb in bin/release/)
# on a Mac: npm run package:mac
```

You can also run **Actions → Release Builds → Run workflow** on
`release/v0.1.0` for downloadable workflow artifacts without publishing a GitHub
Release. Manual runs upload artifacts to the Actions run for 14 days.

## 4. Open the PR `release/v0.x.y -> main`

On GitHub:

- Base: `main`
- Compare: `release/v0.1.0`
- Title: e.g. `Promote release v0.1.0 to main`
- Use `.github/pull_request_template.md` and include:
  - **Summary:** scope since the last `main` promotion
  - **Verification:** commands and results
  - **Limitations / unverified:** e.g. real BLE hardware, macOS/Windows
    signing/runtime, hosted accounts/Strava
  - **Promotion / rollback notes:** scope, tag plan and rollback steps (the PR
    check requires rollback/revert notes for `main`/`release` PRs)
- Add a `type:*` label and optionally `priority:*`; `stage:production` is applied
  automatically for PRs targeting `main`.
- Wait for required checks (Ubuntu, macOS, PR message check) and merge as the
  maintainer.

## 5. Tag the approved `main` commit

After the PR merges:

```sh
git fetch origin
git switch main
git pull --ff-only origin main
git tag -a v0.1.0 -m "CafeRide v0.1.0"
git push origin v0.1.0
```

The tag must exactly match the package version (`v` + version, e.g. package
`0.2.0` → tag `v0.2.0`; prerelease package `0.2.0-beta.1` → tag
`v0.2.0-beta.1`). `Release Builds` validates this before packaging.

Pushing a `v*` tag triggers `.github/workflows/release-build.yml`:

- **Linux job (`ubuntu-latest`):** builds the pinned SimpleBLE 1.4.0 source,
  packages AppImage + `.deb`, verifies the backend reports SimpleBLE and writes
  `SHA256SUMS-linux.txt`.
- **macOS job (`macos-latest`, host arm64):** builds pinned SimpleBLE, packages
  an ad-hoc/unsigned host-architecture `.dmg` and writes `SHA256SUMS-macos.txt`.
  Hosted macOS arm64 runner queues can be delayed; use a self-hosted arm64 Mac
  runner for reliable arm packaging if needed.
- **Publish job (tags only):** creates a GitHub Release with the artifacts and
  checksums. Tags containing `-` (e.g. `v0.1.0-beta.1`) are marked prerelease.

Windows NSIS packaging is configured but omitted from the workflow until the C++
backend has its Winsock port. Linux/macOS beta artifacts are unsigned/ad-hoc;
Gatekeeper/clean-machine/hardware validation is documented in `PACKAGING.md`.

## 6. Verify the release

- Open GitHub → **Actions → Release Builds** and confirm all jobs succeeded.
- Open GitHub → **Releases** and verify the tag, prerelease flag (if applicable),
  `.AppImage`, `.deb`, `.dmg` and checksum files.
- Optionally run the packaged smoke test against a downloaded Linux build or
  verify the checksums locally:

  ```sh
  cd <download-dir>
  sha256sum -c SHA256SUMS-linux.txt
  ```

- Announce/record the release scope and rollback commit/tag.

## Rollback notes

If a release causes a production issue:

- Revert the release PR on `main` (or promote a new `release/vX.Y.Z` branch with
  the fix), then re-tag a new patch version; do not overwrite an existing version.
- If the release was only in `release`/candidate validation, revert the promotion
  commit on `release` and ensure the fix/revert is also on `staging`.
- Keep previous installers/checksums available for reinstall while investigating.
