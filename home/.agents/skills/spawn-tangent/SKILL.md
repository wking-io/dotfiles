---
name: spawn-tangent
description: Hand off tangential or unrelated work discovered mid-task to a new pi agent in a background Rex tab, so the current thread stays focused. Use when you notice a bug, cleanup, flaky test, doc gap, or follow-up that is real but outside the current task's scope, or when the user says "spin that off", "new tab for that", or "tangent".
---

# Spawn a tangent agent in a new Rex tab

Keep the current thread on its task. When you discover worthwhile work that is
tangential or unrelated, write a brief and launch a fresh `pi` agent for it in a
background Rex tab.

## Inside a crew

If `PI_CREW_ROLE` is set you're part of a chief / captain / worker tree:

- **Worker**: don't spawn. List the tangent under "Follow-ups" in your final
  reply; your captain routes it.
- **Captain**: start it as one of your workers instead, so it shows on your
  board: `crew worker <slug> --tier cheap|standard|big --brief <file>`.
- **Chief**: hand it to the captain it belongs to, or start a new captain.

The rest of this skill is for agents outside a crew.

## When to spawn

Spawn when **all** are true:

- The work is concrete and actionable (a specific bug, failing test, dead code,
  missing coverage, stale doc, follow-up refactor), not a vague "could be better".
- It is not required to finish the current task. If the current task is blocked
  on it, it is in scope; do it here instead.
- It is big enough to be worth a separate agent (more than a one-line fix the
  user would expect you to just do inline).
- `REX_SESSION` is set (you are running inside Rex). If not, list the tangent in
  your final reply instead.

Do not spawn for: work the user already declined, speculative refactors,
anything needing credentials or production access, or more than **3** tangents
per user turn. Past 3, list the rest in the final reply instead.

When unsure if the user wants it, ask once in your reply instead of spawning.

## Steps

1. **Check for duplicates.** Skip if a tab with the same name already exists:

   ```sh
   rex window ls -s "$REX_SESSION" --json
   ```

2. **Write a brief** to `${TMPDIR:-/tmp}/pi-tangent-<slug>.md`, not in the repo.
   Give the fresh agent everything it needs, because it gets none of your context:

   ```markdown
   # Tangent: <one-line title>

   Spawned from: <one-line summary of the parent task>
   Repo / cwd: <absolute path>

   ## What I found
   <file paths with line numbers, error output, repro steps, or verified target API/import path if migrating. Facts only.>

   ## Goal
   <what "done" looks like>

   ## Constraints
   - Do not touch files the parent task is editing: <list, or "none">
   - If you will edit files, first create a separate git worktree/branch so you
     do not collide with the parent agent's uncommitted changes (load the
     `worktrees` skill if the repo uses a `.bare` layout; otherwise
     `git worktree add ../<repo>-<slug> -b <branch>`).
   - Do not commit, push, or open MRs unless the user asks in this tab.
   - An MR with a visible Stratus change gets before/after screenshots
     (`deseng-ship` phase 4), even when a test also proves the fix.
   - For formatting, linting, and tests, follow the repo's `repo-validation`
     skill instead of guessing tool commands.
   - Stop and summarize if the scope grows beyond the goal.

   ## Suggested skills
   <skill names relevant to the work>
   ```

   Redact secrets and customer data. Reference existing artifacts by path
   instead of copying them.

3. **Launch the tab** in the background, so focus stays on the current thread.
   Tab name: 2–4 lowercase hyphenated words, prefixed with `↳ `:

   ```sh
   slug=fix-flaky-billing-test
   brief="${TMPDIR:-/tmp}/pi-tangent-$slug.md"
   rex window new -s "$REX_SESSION" "↳ $slug" -c "$PWD" --focus=false --keep-open --json -- \
     env PI_PARENT_SESSION="$PI_SESSION_ID" PI_WORKER_NAME="$slug" \
     pi --name "$slug" @"$brief" "Read the attached tangent brief and carry it out."
   ```

   Passing `PI_PARENT_SESSION` and `PI_WORKER_NAME` (when `PI_SESSION_ID` is
   set) wakes the parent session when the tangent stops; omit `env ...` if
   `PI_SESSION_ID` is unset.

   To pin the same model as the parent, add `--model "$PI_PROVIDER/$PI_MODEL"`.

   Always pass the task as `@file` plus a short message, never inline as
   `pi "<long prompt>"`. SentinelOne treats each argument to `node` as a
   cwd-relative script path; when cwd + `/` + one argument reaches 1024 bytes
   (PATH_MAX), it SIGKILLs the process at exec (exit 137, nothing on stderr, no
   session file). In a typical repo that is an argument of about 990 bytes.

4. **Verify it started.** Wait a few seconds, then capture the new pane
   (`.block_ids[0]` from the JSON output) and confirm pi is running, not showing
   an error:

   ```sh
   rex capture -s "$REX_SESSION" -b "$block" --trim | tail -n 20
   ```

5. **Continue the current task.** Do not monitor or steer the spawned agent
   unless the user asks.

6. **Report in your final reply** with one line per tangent, for example:
   `Spun off ↳ fix-flaky-billing-test: billing.test.ts times out under --runInBand.`
