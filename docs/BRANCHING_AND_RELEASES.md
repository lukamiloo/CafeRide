# Branching, CI, Labels & Release Promotion

CafeRide uses three long-lived branches plus short-lived feature/fix branches.
`staging` is the active integration branch; `release` holds release candidates;
`main` is the production baseline. All current and future feature work targets
`staging` until it is promoted.

For the click-by-click GitHub setup and rollout checklist, see
[`GITHUB_BRANCH_SETUP_STEPS.md`](GITHUB_BRANCH_SETUP_STEPS.md).

## 1. Branch roles

| Branch | Purpose | Who merges into it |
| --- | --- | --- |
| `staging` | Active integration branch; all feature, fix, docs and infra work lands here first. GitHub default branch recommended. | Feature/fix PRs from short-lived branches, back-merges from `main` hotfixes |
| `release` | Release-candidate stabilization branch. | Promotion PR `staging -> release`; release-blocking fix PRs; hotfix back-merges |
| `main` | Production baseline; tagged releases live here. | Promotion PR `release -> main`; urgent hotfix PRs branched from `main` |

Short-lived branches use descriptive names such as `feature/hud-pause`,
`fix/wayland-restore`, `docs/branching` or `hotfix/ble-crash`.

## 2. Promotion cycle

```
feature/fix branch ──PR──▶ staging
                              │
                     promotion PR (full CI green)
                              ▼
                           release ── sign-off, tag, package ──▶ main
                                                                    │
                                              hotfix branch ──PR───┘
                                                                    │
                                         back-merge PR main -> staging (and release)
```

1. **Daily work:** branch from `staging`, open a PR targeting `staging`. CI runs on
   every push and PR. Squash/merge once required checks pass. Do not commit directly
   to `staging`, `release` or `main`.
2. **Periodic promotion to `release`:** when `staging` is stable and full CI is green,
   open a PR `staging -> release` using the PR template. The body must list the scope
   since the last promotion, verification results, limitations, and rollback notes.
   CI must pass on the promotion PR before merge.
3. **Release sign-off:** validate the `release` candidate (run the app, check
   installer/package artifacts if producing them, run the mock protocol smoke test).
   Record the approved commit. Merge `release -> main` via a promotion PR with the
   same scope, verification and rollback notes.
4. **Tag and publish:** tag the approved `main` commit with a semantic version
   (`vMAJOR.MINOR.PATCH`, e.g. `v0.2.0`) and attach/package artifacts using the
   release process. Pushing tags is done by the human maintainer, not agents.
5. **Urgent hotfixes:** branch from `main` (`hotfix/<short-name>`), PR directly to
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
  renderer `npx tsc --noEmit`, `npm test`, `npm run build`, desktop `npm run build`.
- **`TypeScript & desktop (macOS)`**: `npm ci`, `npm run protocol:check`, renderer
  typecheck/tests/build and desktop build. Backend C++ runs on Ubuntu; real
  BLE/SimpleBLE hardware is never required in CI.

CI does not start Supabase or Docker and needs no secrets. The Electron binary
download is skipped in CI (`ELECTRON_SKIP_BINARY_DOWNLOAD=1`) because the desktop
build only type-checks with `tsc`.

Recommended required status checks for `staging`, `release` and `main`:
`Build & test (Ubuntu)`, `TypeScript & desktop (macOS)`, `PR message check`
(`Stage label` is advisory/automatic and should not be required).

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
- Do not allow bypassing the above settings / include administrators.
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
  "enforce_admins": true,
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

### Actions and labels

- **Settings -> Actions -> General -> Workflow permissions:** read-only default
  (the workflows declare the minimal write permissions they need themselves).
  Ensure Actions are enabled for the repository.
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
