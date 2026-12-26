---
name: Add Rule
description: Record a new rule, preference, or working convention from the user in the shared AGENTS.md rules doc and commit it
---

# Add Rule

Use this skill whenever the user adds a rule or standing preference — phrases like
"from now on…", "always…", "never…", "make sure agents…", or "add a rule that…".
It keeps the shared rules doc (`AGENTS.md` at the repo root) current for every agent.

## Workflow

1. Read `AGENTS.md` at the repo root and locate the best section for the rule
   (commit rules, shared workspace, verification, code/architecture conventions,
   docs/README, product/UX conventions, etc.). If no section fits, add a short
   one that matches the document's existing style.
2. Add the rule as a concise imperative bullet. Merge it into an existing related
   rule instead of duplicating; keep the user's intent, scope and any exception.
   Remove or update any rule the new instruction explicitly replaces, but leave
   unrelated content untouched.
3. Apply the rule to the current conversation/work immediately if it affects
   in-flight tasks, and tell any active subagents whose work it affects.
4. Commit only the rules update: `git add AGENTS.md` (never `git add -A`) and
   commit with a clear title and a 3-sentence description body:

   ```sh
   git commit -m "Add rule: <short summary>" \
     -m "<what rule was added>. <why / how it applies>. <where in AGENTS.md it lives>."
   ```

   Other agents may share the working tree; never stage their files. If
   `AGENTS.md` already contains someone else's uncommitted edits, do not commit
   their WIP — wait for them to finish or report the conflict. Do not push.
5. Report the recorded wording (or a close paraphrase) and the commit hash.
