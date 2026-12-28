# Branching, CI, Labels & Release Promotion

CafeRide uses three long-lived branches plus short-lived feature/fix and version
release branches. `staging` is the **only active development branch**; `release`
receives automatic promotions once `staging` builds are stable; `main` is the
production baseline. Actual user releases are prepared on short-lived
`release/vX.Y.Z` branches cut from `release`, then promoted to `main` and tagged.

For the click-by-click GitHub setup and rollout checklist, see
[`GITHUB_BRANCH_SETUP_STEPS.md`](GITHUB_BRANCH_SETUP_STEPS.md).

For the step-by-step release creation checklist (`release/vX.Y.Z -> main`, version
bump, validation, tag and GitHub Release), see
[`RELEASE_BUILD_CREATION.md`](RELEASE_BUILD_CREATION.md). Release numbering,
prerelease channels and increment rules are defined in
[`RELEASE_VERSIONING.md`](RELEASE_VERSIONING.md).

## 1. Branch roles

| Branch | Purpose | Who merges into it |
| --- | --- | --- |
| `staging` | Only active development branch; all feature, fix, docs and infra PRs land here. GitHub default branch. | Feature/fix/docs PRs from short-lived branches, back-merges from `main` hotfixes |
| `release` | Continuously receives automatic promotions from stable `staging` builds; version branches are cut from here. Direct pushes locked. | Automatic promotion PR `staging -> release`; release-blocking fix PRs; hotfix back-merges |
| `main` | Production baseline; tagged user releases live here. Direct pushes locked. | Promotion PR from a `release/vX.Y.Z` version branch; urgent hotfix PRs branched from `main` |

Short-lived branches use descriptive names such as `feature/hud-pause`,
`fix/wayland-restore`, `docs/branching`, `hotfix/ble-crash`, or
`release/v0.2.0`. `release/vX.Y.Z` branches are cut from `release` for each actual
user release.

## 2. Promotion cycle

```
feature/fix branch ──PR──▶ staging
                              │
                 CI green on staging ──▶ automatic promotion PR ──▶ release
                                                                         │
                                        cut release/vX.Y.Z ◀────────────┘
                                              │
                                 validate / build / package / tag plan
                                              │
                                         PR to main ──▶ main ──▶ tag vX.Y.Z
                                                                            │
                                                     hotfix branch ──PR─────┘
                                                                            │
                                             back-merge PR main -> staging / release
```

1. **Daily work:** branch from `staging`, open a PR targeting `staging`. CI runs on
   every push and PR. Merge once required checks pass. All development targets
   `staging`; never develop directly on `release` or `main`.
2. **Automatic promotion `staging -> release`:** `.github/workflows/promote.yml`
   watches successful `CI` runs on pushes to `staging`. When both CI jobs pass, it
   opens (or updates) a `staging -> release` promotion PR with the generated summary,
   verification, limitations and rollback notes, and enables auto-merge. The PR
   merges automatically once required PR checks pass. A stable build means the full
   CI workflow passed on `staging`. Requires `PROMOTION_TOKEN` secret and repository
   auto-merge enabled; without the token the workflow still opens/updates the PR but
   leaves merging to a human. Direct pushes to `release`/`main` are blocked unless a
   maintainer explicitly overrides branch protection.
3. **Cut a version release branch:** when preparing an actual user release, branch
   from `release`:
   ```sh
   git fetch origin
   git switch release
   git pull --ff-only origin release
   git switch -c release/v0.2.0
   git push -u origin release/v0.2.0
   ```
   Validate the release candidate on this branch (run the app, run full tests, build
   packages/installers when packaging is ready, record version notes). Keep
   version-specific fixes on the version branch and port them back to `staging`
   (and `release`) when needed.
4. **Promote to `main`:** open a PR from `release/vX.Y.Z` to `main` with scope,
   verification, limitations and rollback notes. Once required checks pass and the
   maintainer approves/merges, `main` holds the production baseline.
5. **Tag and publish:** tag the approved `main` commit with the semantic version
   (`vMAJOR.MINOR.PATCH`, e.g. `v0.2.0`; prereleases `v0.2.0-beta.1`) and attach
   artifacts/build notes. Pushing tags is done by the human maintainer, not agents.
6. **Urgent hotfixes:** branch from `main` (`hotfix/<short-name>`), PR directly to
   `main` with a rollback note, then open back-merge PRs `hotfix -> staging` and
   `hotfix -> release` (or `main -> staging` / `release`) so the fix is not lost in
   the next cycle. If the hotfix changes `protocol/spec.json`, regenerate generated
   files with `npm run protocol:gen` and run `npm run protocol:check`.

## 3. PR titles and messages

The template at `.github/pull_request_template.md` applies to every PR (normal and
promotion). Rules:

- **Title:** imperative and descriptive, e.g. `Add HUD pause control`,
  `Fix Wayland external-monitor restore freeze`. No `WIP`/`Draft` prefixes (use a
  GitHub draft PR instead). Keep it concise (<= 100 characters).
- **Body summary:** 3-4 concise sentences covering what changed and why.
- **Verification:** list the commands run and their results, for example
  `npm run protocol:check`, `cmake --build build -j`, `ctest --test-dir build --output-on-failure`,
  mock `scripts/protocol_smoke.mjs`, renderer `npx tsc --noEmit` / `npm test` / `npm run build`,
  and desktop `npm run build`.
- **Limitations / unverified:** state explicit gaps (e.g. real BLE trainer/HR
  hardware not tested, macOS not run locally, no Electron visual check). Write `None`
  only when everything relevant was verified.
- **Promotion / rollback notes:** required for PRs targeting `release` or `main`
  (including hotfixes to `main`): what is included since the last promotion,
  verification status, and concrete rollback steps (revert commit/PR or restore
  previous tag). Regular feature PRs write `N/A`.

Commit messages follow `AGENTS.md`: imperative title plus exactly a 3-sentence
description body (what changed, behavior/why, verification/docs). Agents never push
branches, tags, open/merge PRs or change branch protection; they report the exact
commands for the human.

`.github/workflows/pr.yml` runs a lightweight `PR message check` on non-draft PRs:
title length/WIP checks, required `Verification` and `Limitations` sections, and
rollback notes for PRs targeting `release`/`main`.

## 4. CI (GitHub Actions)

`.github/workflows/ci.yml` runs on `pull_request` targeting `staging`, `release` or
`main`, on `push` to those branches, and via `workflow_dispatch`. It uses Node 22,
`permissions: contents: read`, and cancels superseded runs per PR/ref.

- **`Build & test (Ubuntu)`** (primary, full checks): `npm ci`,
  `npm run protocol:check`, CMake configure/build of the mock-only backend (no
  SimpleBLE, `libssl-dev` installed via apt), `ctest`, isolated mock protocol smoke
  test (temp `HOME`, temp `CAFERIDE_WORKOUTS_FILE`, dynamic free port, cleanup trap),
  renderer `npx tsc --noEmit`, `npm test`, `npm run build`, desktop `npm run build`,
  and unpacked packaging smoke (`npm run package:dir`) asserting the mock-only
  `resources/backend/linux/caferide-backend`, renderer pages, `app.asar` and
  `resources/THIRD_PARTY_NOTICES.txt`.
- **`TypeScript & desktop (macOS)`**: `npm ci`, `npm run protocol:check`, renderer
  typecheck/tests/build and desktop build. Backend C++ runs on Ubuntu; real
  BLE/SimpleBLE hardware is never required in CI.

CI does not start Supabase or Docker and needs no secrets. The Electron binary
download is skipped in CI (`ELECTRON_SKIP_BINARY_DOWNLOAD=1`) because the desktop
build only type-checks with `tsc`.

Recommended required status checks for `staging`, `release` and `main`:
`Build & test (Ubuntu)`, `TypeScript & desktop (macOS)`, `PR message check`
(`Stage label` is advisory/automatic and should not be required).

### Release build workflow

`.github/workflows/release-build.yml` builds installers separately from CI:
manual **Actions → Release Builds → Run workflow** or `v*` tag pushes build Linux
(AppImage + `.deb`) and macOS (host-arch unsigned/ad-hoc `.dmg`) artifacts, upload
them to the Actions run, and on tags publish them with SHA-256 checksums to a GitHub
Release. Run it from `staging` (or an approved release commit) after the workflow is
merged to the default branch. Windows packaging remains blocked on the backend
Winsock port. See `docs/PACKAGING.md` for the job details and limitations.

### Automatic promotion workflow

`.github/workflows/promote.yml` runs after the `CI` workflow completes successfully
for a **push to `staging`** (both Ubuntu and macOS jobs green). It:

- Compares `release...staging` and skips when there is nothing to promote.
- Creates or updates one open PR `staging -> release` with
  `Promote staging to release (<short-sha>)` and a generated body containing Summary,
  Verification, Limitations and Promotion/rollback notes; applies
  `stage:release`/`type:infra` when available.
- Enables auto-merge (merge commit) when the `PROMOTION_TOKEN` repository secret is
  configured; required PR checks (CI + PR message check) must then pass before it
  merges.
- Without `PROMOTION_TOKEN`, the workflow uses `GITHUB_TOKEN`, opens/updates the PR,
  skips auto-merge with a warning, and the maintainer merges manually after checks.

To enable full automatic promotion: add a repository secret `PROMOTION_TOKEN` (a
classic PAT with `repo`, or fine-grained token with Contents read, Pull requests
read/write, Issues read/write, Metadata read), enable **Allow auto-merge** in
**Settings -> General**, and ensure required checks are configured on `release`.
Never commit the token. Promotion `release/vX.Y.Z -> main` remains a manual maintainer
sign-off step.

## 5. Labels

Manifest: `.github/labels.yml` (single source of truth). Sync/update all labels
(creates missing, updates color/description) with curl and a token:

```sh
GITHUB_TOKEN=<token-with-repo-issue-write> scripts/github-labels.sh
# or, if gh is installed:
GH_TOKEN="$(gh auth token)" scripts/github-labels.sh
```

`Stage label` in `.github/workflows/pr.yml` automatically applies the stage label
matching the PR base branch and creates it if missing (removing stale `stage:*`
labels on retarget):

| Label | Color | Meaning |
| --- | --- | --- |
| `stage:staging` | `1d76db` | PR targets `staging` (active integration) |
| `stage:release` | `6f42c1` | PR targets `release` (release candidate promotion) |
| `stage:production` | `0e8a16` | PR targets `main` (production release) |
| `type:feature` | `a2eeef` | New feature or enhancement |
| `type:fix` | `d73a4a` | Bug fix |
| `type:docs` | `0075ca` | Documentation only |
| `type:infra` | `fbca04` | Build, CI, tooling, or repository infrastructure |
| `type:refactor` | `c5def5` | Code cleanup without behavior change |
| `type:test` | `bfd4f2` | Tests only |
| `priority:high` | `b60205` | Urgent: blocks current promotion or breaks `main` |
| `priority:medium` | `d4c5f9` | Should be handled in the current cycle |
| `priority:low` | `cccccc` | Nice to have; can wait |

Add one `type:*` and (optionally) one `priority:*` label manually to each PR. Stage
labels are automatic. Labels not in the manifest can be created in the GitHub UI
under **Issues -> Labels -> New label** with the same name/color/description.

## 6. One-time GitHub setup (human only)

These settings live in GitHub, not in repo files; an agent cannot apply them
without push/API auth. Run from the repo after the new files are committed to
`main` (or your chosen baseline):

### Push branches

```sh
git push origin main
git push -u origin staging release
# later, tag releases from an approved main commit:
# git tag -a v0.2.0 -m "CafeRide v0.2.0" && git push origin v0.2.0
```

### Default branch

Recommended: make `staging` the repository default branch so new PRs target it
automatically while active work lands there.

- UI: **Settings -> General -> Default branch -> switch to `staging`**.
- Optional API (with `gh` authenticated as admin):

```sh
gh api -X PATCH repos/lukamiloo/CafeRide -f default_branch=staging
```

### Branch protection (`staging`, `release`, `main`)

UI steps for each branch: **Settings -> Branches -> Add branch protection rule**
(or **Rulesets**), branch name pattern exact match, then enable:

- Require a pull request before merging (required approvals: `0` for a solo
  maintainer, or `1` if a second reviewer is available; dismiss stale approvals
  on new pushes).
- Require status checks to pass before merging: `Build & test (Ubuntu)`,
  `TypeScript & desktop (macOS)`, `PR message check`; require branches to be up
  to date before merging.
- Require conversation resolution before merging (optional but recommended).
- Lock direct pushes: enable branch protection for all three branches. For strict
  no-bypass lock set **Do not allow bypassing the above settings / include
  administrators** (`enforce_admins: true`). To allow an explicit maintainer override
  for `release`/`main`, leave administrators able to bypass
  (`enforce_admins: false`) and use that only when overriding the lock deliberately.
- Disallow force pushes and deletions.

Optional `gh` command (after the three branches exist on `origin`; adjust
`required_approving_review_count` if you want human approvals). Run the JSON
payload for each branch:

```sh
for branch in staging release main; do
  gh api -X PUT "repos/lukamiloo/CafeRide/branches/$branch/protection" --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "checks": [
      { "context": "Build & test (Ubuntu)" },
      { "context": "TypeScript & desktop (macOS)" },
      { "context": "PR message check" }
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "required_approving_review_count": 0,
    "dismiss_stale_reviews": true
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false,
  "required_conversation_resolution": true
}
JSON
done
```

Equivalent REST calls with curl need a token with admin repo scope (branch
protection cannot be set with the default `GITHUB_TOKEN`). UI setup above is
equivalent and does not require `gh`.

### Actions, auto-merge, labels and promotion token

- **Settings -> Actions -> General -> Workflow permissions:** read-only default
  (the workflows declare the minimal write permissions they need themselves).
  Ensure Actions are enabled for the repository.
- **Settings -> General -> Allow auto-merge:** enable so the automatic promotion PR
  can merge once required checks pass.
- **Settings -> Secrets and variables -> Actions:** add `PROMOTION_TOKEN` with a
  classic PAT (`repo`) or fine-grained token (Contents read, Pull requests
  read/write, Issues read/write, Metadata read). Without it the promotion workflow
  only opens/updates the PR and a human merges it.
- Create/sync labels: run `scripts/github-labels.sh` as shown in section 5, or
  create them manually from the table.
- **Settings -> Branches**: add protection only after branches are pushed; required
  check names appear after the first CI run on the repository.

## 7. Local verification checklist

```sh
npm run protocol:check
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j
ctest --test-dir build --output-on-failure
# mock smoke test per AGENTS.md (isolated temp HOME/workouts, free port)
cd clients/renderer && npx tsc --noEmit && npm test && npm run build
cd clients/desktop && npm run build
```

Real BLE trainer/heart-rate hardware and Electron visual/E2E behavior are not
verified by CI; state those limits explicitly in PRs.
