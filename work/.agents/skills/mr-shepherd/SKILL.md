---
name: mr-shepherd
description: Shepherd one or more GitLab MRs to green CI, zero open threads, and no conflicts. Use when asked to review AI comments, fix CI failures, resolve MR threads, rebase on staging, or get open MRs ready to merge.
---

# MR Shepherd

Get every assigned GitLab MR in `cloudflare/fe/stratus` (project `5762`, host `gitlab.cfdata.org`) to ready-to-merge: clean branch, no conflicts, green CI, zero open threads, current description.

## Steps

Loop over each assigned MR until it is done (or blocked only on human approvals, Delta visual review, or a confirmed staging-wide failure):

1. **Sync branch.** `git fetch origin`. Ensure the local branch matches remote tip and nothing is uncommitted or unpushed. Build on remote tip; never overwrite another push. Never use `git stash` (shared across worktrees).
2. **Clear conflicts.** Check `has_conflicts` via `glab api projects/5762/merge_requests/<iid>`. If true, rebase onto `origin/staging`, resolve conflicts, validate (step 5), and push with `--force-with-lease`.
3. **Get CI green.** Inspect the head pipeline (`glab api projects/5762/merge_requests/<iid>/pipelines?per_page=3`) and failed jobs:
   - **Infra / runner / clone failure**: retry the pipeline (`glab api -X POST projects/5762/pipelines/<id>/retry`).
   - **MR-caused failure**: fix, validate, and push.
   - **Unrelated / staging-flaky test**: confirm against `staging`'s recent pipeline before calling it flaky; report it and leave it out of the MR.
   - **Stale oxlint suppressions on staging**: prune only entries for files this MR touches.
4. **Resolve every open discussion thread** (`glab api "projects/5762/merge_requests/<iid>/discussions?per_page=100"`):
   - **Bot thread (`gsa_claude`, etc.):** verify against the code. If a pushed commit already fixes it, reply with the SHA and resolve. If valid, fix, validate, push, reply, and resolve. If a false positive, reply with evidence (`file:line` or test output) and resolve.
   - **Human thread:** fix and reply; resolve only if you did exactly what they asked, otherwise reply and leave open for them.
   - After pushing, check for any new `gsa_claude` review notes (~1–3 min) and handle those too.
5. **Validate before every push.** Run `oxfmt` and `oxlint` on changed files, `vitest related`, and type-check. Let git hooks run (never `--no-verify`).
6. **Keep description current.** Ensure the description matches the final scope, includes before/after screenshots for UI changes (`deseng-ship` phase 4), and lists code owners from `approval_state`. Never add or request reviewers.

## Done

Reply with a one-row-per-MR table: MR, pipeline status, open threads, conflicts, pushed SHA, and blockers (approvals / Delta / staging flake). Done when every assigned MR is green with 0 unresolved bot threads and no conflicts, or its exact blocker is reported.
