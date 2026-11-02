---
description: Get a Stratus MR's pipeline green — rebase on staging, fix conflicts, revalidate, force-push, watch CI, separate real failures from flaky tests
argument-hint: "[MR iid(s), default: this branch's MR]"
---
Get CI green for MR ${@:-the MR for the current branch} (Stratus, GitLab project 5762), without changing its scope.

1. `git fetch origin`, then rebase this branch onto `origin/staging` and resolve any conflicts in favor of keeping both the MR's intent and staging's changes.
2. Rerun validation on the touched files per the `repo-validation` skill: the owning Vitest tests plus oxfmt, oxlint, and type-check.
3. Push with `git push --force-with-lease`. Keep `git stash` out of this: stashes are shared across worktrees.
4. Watch the new pipeline to completion (`glab api projects/5762/merge_requests/<iid>/pipelines`, then the pipeline's jobs). For each failed job, read its log and decide:
   - **Caused by this MR**: fix it, revalidate, push, and watch again.
   - **Unrelated flaky test**: retry the job once. If it fails again, name the test and file, and spin it off with `spawn-tangent` only if I ask.
5. Finish with one line per MR: pipeline status and link, merge status (mergeable, conflicts, approvals), what you fixed, and any flaky tests seen.
