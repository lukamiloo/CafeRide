# GitHub Branch, CI, Labels & Promotion Setup — Step by Step

This is the hands-on implementation runbook for enabling the workflow described in
[`BRANCHING_AND_RELEASES.md`](BRANCHING_AND_RELEASES.md). The workflow files, label
manifest, PR template and scripts are already committed locally on `main` and the
local `staging`/`release` branches point at the same baseline. The remaining steps
are GitHub-side configuration, which the human maintainer performs (agents never
push or change GitHub settings).

## What is already prepared locally

Branches:

- `staging` — the **only active development branch** (GitHub default branch).
- `release` — receives automatic promotions from stable `staging` builds; locked
  from direct pushes unless a maintainer explicitly overrides.
- `main` — stable/production baseline; updated by promotion PRs from
  `release/vX.Y.Z` version branches; locked from direct pushes unless overridden.

Version release branches (`release/vX.Y.Z`) are short-lived branches cut from
`release` when preparing an actual user release.

Files:

- `.github/workflows/ci.yml` — Ubuntu full build/tests/protocol smoke and macOS
  TypeScript/desktop build checks on pushes and PRs to `staging`, `release`, `main`.
- `.github/workflows/promote.yml` — automatically opens/updates a
  `staging -> release` PR after a successful CI run on `staging` and enables
  auto-merge when `PROMOTION_TOKEN` is configured.
- `.github/workflows/pr.yml` — automatic `stage:*` label based on PR base branch plus
  PR title/body checks.
- `.github/pull_request_template.md` — required summary, verification, limitations
  and promotion/rollback sections.
- `.github/labels.yml` — declarative label manifest.
- `scripts/github-labels.sh` — creates/updates labels through the GitHub REST API.
- `docs/BRANCHING_AND_RELEASES.md` — branch roles, promotion cycle, PR rules, required
  checks and GitHub settings reference.
- `AGENTS.md` — standing agent rules for branch flow and PR messages.

## Step 1 — Verify the local branch setup

Run from the repository root:

```sh
git status
git branch -vv
git log --oneline -3
```

Expected: clean working tree and local `staging`/`release` pointers at the baseline
you want promoted. Only `staging` should receive active development commits.

## Step 2 — Push the three long-lived branches

```sh
git push origin main
git push -u origin staging release
```

Verify on GitHub that `main`, `staging` and `release` exist under **Branches**.

## Step 3 — Make `staging` the default branch

Recommended so new pull requests target `staging` automatically while active work
lands there.

- **UI:** GitHub repo → **Settings → General → Default branch** → select `staging`.
- **API (optional, with `gh` authenticated as admin):**

  ```sh
  gh api -X PATCH repos/lukamiloo/CafeRide -f default_branch=staging
  ```

## Step 4 — Create/sync repository labels

The manifest lives in `.github/labels.yml`. Sync it with a token that can manage
repository labels (classic token scope `repo`, or fine-grained Issues read/write):

```sh
GITHUB_TOKEN=<token> scripts/github-labels.sh
```

Alternatively, if `gh` is installed/authenticated:

```sh
GH_TOKEN="$(gh auth token)" scripts/github-labels.sh
```

Or create them manually in GitHub → **Issues → Labels** matching the manifest
(`stage:staging`, `stage:release`, `stage:production`, `type:*`, `priority:*`).

The PR workflow also auto-creates the relevant `stage:*` label if it is missing, but
pre-creating all labels keeps colors/descriptions consistent.

## Step 5 — Check Actions settings and run the first CI pass

1. Open GitHub → **Actions** and confirm workflows are enabled.
2. GitHub → **Settings → Actions → General → Workflow permissions**: leave the
   repository default read-only; the workflows request their own minimal permissions
   (`issues: write` / `pull-requests: write` for the PR/promotion jobs, read-only for
   CI).
3. GitHub → **Settings → General → Allow auto-merge**: enable so the automatic
   `staging -> release` promotion PR can merge after required checks pass.
4. GitHub → **Settings → Secrets and variables → Actions → New repository secret**:
   add `PROMOTION_TOKEN` with a classic PAT (`repo` scope) or fine-grained PAT
   (Contents read, Pull requests read/write, Issues read/write, Metadata read).
   Without this secret the workflow opens/updates the PR but skips auto-merge with a
   warning.
5. The push in Step 2 should trigger CI on the branches. Open the **Actions** tab and
   wait for the runs to finish.
6. Confirm both jobs pass:
   - `Build & test (Ubuntu)`
   - `TypeScript & desktop (macOS)`
7. If a job fails, open its logs. Common first-run issues:
   - Node version mismatch — CI uses Node 22 matching the repo docs.
   - Missing `libssl-dev` — the Ubuntu job installs it before CMake.
   - Stale generated protocol files — run `npm run protocol:gen` locally, commit, push.
   - PR workflows do not run on the initial branch push; they run when a PR is opened.

Wait for the first CI run before Step 6 so the required check names are registered on
the repository.

## Step 6 — Protect `staging`, `release`, and `main`

In GitHub → **Settings → Branches → Add branch protection rule** (or **Rulesets**)
for each branch (`staging`, `release`, `main`) with exact branch name match:

- Require a pull request before merging.
  - Required approvals: `0` for a solo maintainer, or `1` if you have a second
    reviewer.
  - Dismiss stale pull request approvals when new commits are pushed.
- Require status checks to pass before merging and require branches to be up to date:
  - `Build & test (Ubuntu)`
  - `TypeScript & desktop (macOS)`
  - `PR message check`
  - Do **not** require `Stage label`; it is advisory/automatic.
- Require conversation resolution before merging (recommended).
- Lock direct pushes on all three branches. `enforce_admins: false` (leave
  **Include administrators** off) allows a maintainer to explicitly override the
  lock for `release`/`main` in emergencies; set `enforce_admins: true` for strict
  no-bypass protection.
- Disallow force pushes and deletions.

Optional `gh` command (run after branches exist on `origin` and the first CI run
registered the check names):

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

## Step 7 — Test a feature PR into `staging`

Create a tiny docs/test branch, push it, and open a PR against `staging`:

```sh
git switch -c docs/test-workflow
# make a small docs change
git add <changed-file>
git commit -m "Document workflow test" -m "Add a small documentation note. It verifies the PR template and label automation. Verified by inspection."
git push -u origin docs/test-workflow
```

Open the PR on GitHub with base `staging` and check:

- `stage:staging` is applied automatically.
- `Stage label`, `Build & test (Ubuntu)`, `TypeScript & desktop (macOS)` and
  `PR message check` run.
- The PR body follows `.github/pull_request_template.md` (Summary, Verification,
  Limitations / unverified, Promotion / rollback notes).
- Add one `type:*` label and optionally a `priority:*` label.
- Merge once checks pass; delete the short-lived branch.

## Step 8 — Regular development cycle

For each piece of work:

```sh
git fetch origin
git switch staging
git pull --ff-only origin staging
git switch -c feature/<short-name>
# ...work, test, commit...
git push -u origin feature/<short-name>
```

Open PR `feature/<short-name> -> staging`. Use the template. `staging` is the only
active development branch; `release` and `main` are locked from direct pushes unless
a maintainer explicitly overrides.

## Step 9 — Automatic promotion `staging` -> `release`

When a push to `staging` passes the `CI` workflow (both `Build & test (Ubuntu)` and
`TypeScript & desktop (macOS)`), `.github/workflows/promote.yml` automatically:

1. Creates or updates a PR `staging -> release` titled
   `Promote staging to release (<short-sha>)` with Summary, Verification,
   Limitations / unverified and Promotion / rollback notes.
2. Applies `stage:release` and `type:infra` labels when the labels exist.
3. Enables auto-merge (merge commit) when the `PROMOTION_TOKEN` secret is configured;
   the PR merges after required PR checks pass. Without the secret it still opens the
   PR but skips auto-merge with a warning, and you merge manually after checks pass.

Stable build definition: successful CI on a `staging` push, followed by green
required checks on the promotion PR. If CI fails, no promotion PR is created/merged.

## Step 10 — Cut a version branch from `release`, promote to `main`, tag

For an actual user release, branch the version from `release`:

```sh
git fetch origin
git switch release
git pull --ff-only origin release
git switch -c release/v0.2.0
git push -u origin release/v0.2.0
```

Validate the version branch (full tests, app smoke/visual checks, installer/package
builds when available), open a PR `release/v0.2.0 -> main` with scope, verification,
limitations and rollback notes, and merge once required checks pass. Then tag the
approved `main` commit (human only):

```sh
git fetch origin
git switch main
git pull --ff-only origin main
git tag -a v0.2.0 -m "CafeRide v0.2.0"
git push origin v0.2.0
```

Use semantic tags such as `v0.2.0-beta.1` for beta channels and `v0.2.0` for stable
releases when packaging/update infrastructure is added. Port any version-branch-only
fixes back to `release`/`staging` via PR.

## Step 11 — Hotfix flow

If a production bug needs an urgent fix:

```sh
git fetch origin
git switch main
git pull --ff-only origin main
git switch -c hotfix/<short-name>
# fix, test, commit
git push -u origin hotfix/<short-name>
```

Open a PR to `main` with rollback notes; after merge, open back-merge PRs to
`release` and `staging` so the fix is not lost in the next promotion.

## Step 12 — Verify the full setup checklist

- [ ] `main`, `staging`, `release` exist on GitHub.
- [ ] `staging` is the default branch.
- [ ] Labels from `.github/labels.yml` exist (script or manual).
- [ ] First CI run passed on `staging`.
- [ ] Branch protection enabled on all three branches with required checks; direct
      pushes locked (maintainer override optional via `enforce_admins: false`).
- [ ] Auto-merge enabled and `PROMOTION_TOKEN` secret configured.
- [ ] Test PR to `staging` gets `stage:staging`, passes CI and PR message check.
- [ ] Successful `staging` CI opens/updates `staging -> release` PR and auto-merges
      after required PR checks.
- [ ] Version branches are cut as `release/vX.Y.Z` from `release`; promotion PRs to
      `main` require rollback notes and CI.
- [ ] Merging into `staging`/`release`/`main` requires a PR and passing checks.
- [ ] Agents use `staging` as the only development target and never push or change
      GitHub settings; the human handles pushes, PRs, tags and protection changes.

## Troubleshooting

- **`PR message check` fails:** use the PR template; include headings `## Verification`
  and `## Limitations / unverified`; promotion PRs to `release`/`main` must mention
  rollback/revert.
- **A required check is missing in branch protection:** checks appear only after the
  workflow has run once; run CI on the branch or open a test PR, then add the check.
- **`Stage label` cannot write labels:** confirm Actions workflow permissions allow
  `issues: write`/`pull-requests: write`; repository settings must permit workflows
  to request those permissions.
- **Label sync returns 401/403:** use a token with repository Issues read/write
  permission; `GITHUB_REPOSITORY=owner/repo` can override remote-derived repo name.
