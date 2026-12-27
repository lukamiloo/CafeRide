# GitHub Branch, CI, Labels & Promotion Setup — Step by Step

This is the hands-on implementation runbook for enabling the workflow described in
[`BRANCHING_AND_RELEASES.md`](BRANCHING_AND_RELEASES.md). The workflow files, label
manifest, PR template and scripts are already committed locally on `main` and the
local `staging`/`release` branches point at the same baseline. The remaining steps
are GitHub-side configuration, which the human maintainer performs (agents never
push or change GitHub settings).

## What is already prepared locally

Branches:

- `main` — stable/production baseline, currently `bc7c97a` (ahead of
  `origin/main` by 2 commits).
- `staging` — active integration branch, points at `bc7c97a`.
- `release` — release-candidate branch, points at `bc7c97a`.

Files:

- `.github/workflows/ci.yml` — Ubuntu full build/tests/protocol smoke and macOS
  TypeScript/desktop build checks on pushes and PRs to `staging`, `release`, `main`.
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

Expected: clean working tree; `staging`, `release` and `main` all at the same
baseline commit (`bc7c97a` on this machine). If you have changed `main` since, make
sure `staging`/`release` contain the commits you want.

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
   (`issues: write` / `pull-requests: write` for the PR label job, read-only for CI).
3. The push in Step 2 should trigger CI on `main`, `staging` and `release`. Open the
   **Actions** tab and wait for the runs to finish.
4. Confirm both jobs pass:
   - `Build & test (Ubuntu)`
   - `TypeScript & desktop (macOS)`
5. If a job fails, open its logs. Common first-run issues:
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
- Do not allow bypassing the above settings (include administrators).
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

Open PR `feature/<short-name> -> staging`. Use the template. All normal work lands
on `staging`; do not commit directly to `staging`, `release` or `main`.

## Step 9 — Promote `staging` to `release`

When `staging` is stable and its CI is green:

1. Open a PR with base `release` and compare `staging`.
2. Fill the promotion/rollback section: scope since the last promotion, verification
   results, limitations, rollback steps (revert PR or restore previous tag/build).
3. Add `type:infra` or appropriate `type:*` label.
4. Wait for required checks to pass and merge.

## Step 10 — Promote `release` to `main` and tag a release

After release-candidate validation on `release`:

1. Open a PR with base `main` and compare `release`; include the same scope,
   verification and rollback notes.
2. Wait for required checks and merge.
3. Tag the approved `main` commit and push the tag (human only):

```sh
git fetch origin
git switch main
git pull --ff-only origin main
git tag -a v0.2.0 -m "CafeRide v0.2.0"
git push origin v0.2.0
```

Use semantic tags such as `v0.2.0-beta.1` for beta channels and `v0.2.0` for stable
releases when packaging/update infrastructure is added.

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
- [ ] Branch protection enabled on all three branches with required checks.
- [ ] Test PR to `staging` gets `stage:staging`, passes CI and PR message check.
- [ ] Promotion PR to `release` requires rollback notes and CI.
- [ ] Merging into `staging`/`release`/`main` requires a PR and passing checks.
- [ ] Agents use `staging` as the work target and never push or change GitHub
      settings; the human handles pushes, PRs, tags and protection changes.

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
