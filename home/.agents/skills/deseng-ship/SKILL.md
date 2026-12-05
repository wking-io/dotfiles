---
name: deseng-ship
description: Ship a finished Stratus fix as a DESENG Jira ticket, branch, commit, and merge request with before/after screenshots or, without UI changes, reproducible proof. Use when the user says "make a jira and MR", "make an MR for this", or "ticket and MR", including in tangent tabs.
argument-hint: "[extra context, e.g. Sentry issue or chat thread]"
---

# DESENG ship: fix → ticket → MR

Start from a fix in the current Stratus worktree. Stratus repo skills own the
generic mechanics: load `commit`, `pr`, and `repo-validation` from
`.agents/skills/` when their phase starts, and follow them unless this file
overrides them. Stratus has no ticket or branch skill since !47986; phases 2
and 3 below are the whole procedure for those.

**Inside an Eir run** (a run ID under `.eir/runs/`), Eir's Stratus profile
points here as its playbook. Follow Eir's `references/ship.md`: this skill
still owns the ticket, commit format, and how screenshots are taken; Eir owns
the branch (`eir ticket RUN KEY` renames it), screenshot records
(`eir capture`), push, and the draft MR (`eir_publish`). Skip phase 3's branch
and push steps and phase 5's MR creation there.

Use **synthetic data** in all artifacts. Describe real emails, account names,
and hostnames; never attach them.

## 1. Confirm the fix

Run `repo-validation` on the touched files: the owning test runner plus
`oxfmt --check` and `pnpm lint:oxlint`. Decide the **proof mode**:

- **UI**: anything a user can see changes, including copy, layout, or states. Capture screenshots (phase 4).
- **No UI**: make a test that fails on `origin/staging` and passes on the branch. Save both runs' output. When the trigger is a Sentry issue, also record the event evidence (issue ID, events/users, the stack frame the fix addresses).

Done when the checks are clean and the proof mode is chosen.

## 2. Ticket

Create the ticket through cf-portal (load `cf-portal` first): `jira_mcp_server_create_jira_ticket` (look up the Task `issueTypeId` with `jira_mcp_server_get_jira_project_issue_types`), then `jira_mcp_server_assign_jira_ticket` to the user from `jira_mcp_server_get_jira_current_user`. Use these DESENG defaults, which match recent team tickets:

- Project `DESENG`, type `Task`, priority `P4 Normal`, assignee = current user, no epic, no sprint.
- Summary: imperative and user-visible ("Remove gray background from Worker variable names").
- Description in Jira wiki markup: `h2. Context` (the trigger: Chat `[Thread|url]`, Sentry issue link with events/users, or the parent MR), `h2. Cause`, `h2. Scope`, `h2. Out of scope` (follow-ups, product questions).

Done when the API returns a `DESENG-####` key.

## 3. Branch and commit

- Branch `<git-email-user>/DESENG-####` from `origin/staging`. Carry the fix over with `git checkout -b <branch> origin/staging`.
- Stage **only the files you changed**. The worktree often has unrelated edits; leave them unstaged.
- Commit per the `commit` skill: `fix(DESENG-####): <imperative summary>`, a short body with the cause, then the `get-co-authors` trailers.
- `git push -u origin <branch>`. The push is fine when git prints `[new branch]`. If the hook's auto-install prints pnpm `401`/`ERR_PNPM_META_FETCH_FAIL`, the cached registry token is missing or expired: the `npm-token-shims/pnpm` wrapper only reads the cache. Ask the user to run `npm-token` in fish.

Done when the branch exists on `origin` with exactly the fix commit.

## 4. Proof

### UI: before/after screenshots

Capture MR screenshots **only from the local Dash server for the worktree that holds the fix** (a local build proxied to production data). Each worktree has its own port and Rex tab, `prod:<worktree-basename>`, managed by `stratus-prod`; the main checkout keeps `https://localhost:7445`. Simulated renders, preview environments, and production itself are out of bounds for MR screenshots.

Use **static mode** (`stratus-prod --static`) for before/after captures: it builds the worktree once (about 30 s) and serves the built files with the same production proxy, shared session and User-Agent as `pnpm prod`, in about 350 MB instead of the dev server's 7-45 GB. Keep dev mode (`stratus-prod <worktree>`, HMR) for interactive work while you are still changing code.

1. **Start the server.** Run `stratus-prod --static <worktree>`. It builds in the foreground, opens the `prod:<worktree-basename>` tab, waits until the server listens, and prints the URL (or reports the running one). In a pi session started inside the worktree, `$DASH_BASE` already holds its URL; otherwise `export DASH_BASE=$(stratus-prod --url <worktree>)`. Stop it with `stratus-prod --stop <worktree>` once the captures are uploaded.
   - A worktree runs one server at a time. If a dev server already runs for it, `--static` refuses: stop your own with `stratus-prod --stop <worktree>` first.
   - A failed build prints the end of its log and the log path. Fix the build; there is no stale module graph to restart in static mode.
   - If `stratus-prod` refuses (no `node_modules`, port taken, server cap), stop and ask the user. Do not start a server another way, and do not borrow another worktree's port: that agent's branch is what it serves.
2. **Attach the browser.** Use the repo's `dash-browser-verify` skill with `SEED_ORIGIN=https://dash.cloudflare.com` and `DASH_BASE=$DASH_BASE`. It needs the debug Chrome on port 9222 (`.agents/skills/dash-browser-verify/scripts/launch-chrome.sh https://dash.cloudflare.com`). The user logs in by SSO once in that window. Ask them to, then confirm with `curl -s http://127.0.0.1:9222/json/version`.
3. **Pick test data in Burrito Bot.** Do all testing in the **Burrito Bot** account. The login is `Administrator Read Only` there, so creating resources fails with `403`: choose an existing resource whose visible values are clearly test data (for example, Worker `test-metrics-export-140826-worker-a` with `E2E_VERSION = v1`). Inspect values through the API before choosing, and crop to the changed region so unrelated names stay out of frame. Never capture account IDs, customer data, or real emails. If no suitable resource exists, add in-app MSW handlers (dash-browser-verify Tier 2) and keep them out of the commit.
   - States Burrito Bot can't reach (error branches, missing permissions, empty or feature-off pages) get MSW handlers by default: mock the API response that produces the state and capture it without asking. A hard-to-reach state is a reason to mock, never a reason to drop screenshots or fall back to test-only proof for a UI change.
4. **Capture after, then before** with [`scripts/capture-local.cjs`](scripts/capture-local.cjs) (usage and step syntax are in its header comment). Use it instead of writing your own Playwright or CDP script: it seeds the session onto localhost, sets the theme before the app boots without changing the saved Appearance, crops, always closes its page, and waits for a slot when 3 runs already share :9222. A failed run saves `<shot>-FAIL.png` and exits within about a minute.
   - **Forms, dialogs, and any state behind clicks**: list the actions and `shot`s in `STEPS` and pass the before server as `BEFORE_BASE`. Run it from the worktree (Playwright comes from its `node_modules`). One run writes `<label>-before-<shot>-<mode>.png` and `<label>-after-<shot>-<mode>.png`:

     ```sh
     ROUTE='settings/notifications/silences/create' MODES=light BEFORE_BASE=https://localhost:7544 \
     STEPS='[{"click":{"role":"button","name":"1h"}},{"shot":"filled","clip":"form"},
            {"click":{"role":"button","name":"Save"},"force":true},{"shot":"error","clip":"form"}]' \
     node ~/.agents/skills/deseng-ship/scripts/capture-local.cjs silence "$OUT"
     ```

     The before server is another worktree's static server on `staging` (the form sweep shares one; see its `SCREENSHOTS.md`), or this worktree rebuilt at base as below.
   - **One element**: `TARGET` (plus `CLIP_TO`, `HEADER`) without `STEPS`; it prints the target's `class` per capture, so you can confirm which code rendered.
   - **After**: run with the branch as committed.
   - **Before** without a second server: write the base version over the file with `git show origin/staging:<fix-file> > <fix-file>`, run `stratus-prod --rebuild <worktree>` (rebuilds in place; the server and session keep running), capture, then `git checkout -- <fix-file>` and `stratus-prod --rebuild <worktree>` again so the server serves the branch. Confirm `git status` is clean for that file. (`git stash` is shared across worktrees; leave it alone.)
   - Every state the fix touches gets a pair (each message, each error variant), not only the first one. For a shared component, that means each variant it renders (formats, sizes, truncation cases) and its hover and focus states (tooltips, popovers), on a demo page if its call sites don't show them all. For multi-dialog or sweep MRs, capture a representative before/after gallery across affected areas (grouped in collapsible `<details>`), not a single dialog, cropped tightly so the before/after difference is obvious at a glance.
   - **Custom Playwright CDP scripts** (only when `page.route()` mocking or multi-route batching makes `capture-local.cjs` impractical): always reuse `browser.contexts()[0].newPage()` — never call `browser.newContext()` over CDP (fails with `Browser.setDownloadBehavior`); acquire a slot in `~/.local/state/capture-local` (max 3 concurrent connections on `:9222`) so parallel workers don't trigger `ECONNRESET`/timeouts; and close every page in `finally`.
5. **Check.** View every PNG with `read`. Before must show the bug, after must not, and no frame may show a login page, spinner, or real data.
6. **Upload** each PNG with [`scripts/upload-to-gitlab.sh`](scripts/upload-to-gitlab.sh). It prints the markdown link.
   - **Recapture after UI edits:** if you change visible UI after taking screenshots (including follow-up tweaks or review-comment fixes), recapture every affected screenshot from the latest commit and update the MR description before reporting ready.

Done when uploaded before/after links exist for each touched state, in dark and light, each after captured from this worktree's `$DASH_BASE`, and visually checked.

### No UI: reproducible proof

Done when the MR can show the failing-then-passing test run (command plus the relevant output lines), and, for Sentry-triggered fixes, the event evidence the test reproduces.

## 5. Merge request

Follow the `pr` skill's template, with these DESENG conventions from recent merged MRs:

- Title `DESENG-#### | <imperative summary>`. Use `--remove-source-branch --squash-before-merge --yes`, and add the `/label ~made-with-ai` line.
- **Concise**: a reviewer reads the description in under a minute. What changed and why in 2–4 sentences, then the proof. Write each section for the final scope. When scope changes later, rewrite the description; never append a postscript.
- **Proof**: the Before/After table (UI), or the failing/passing test output plus event evidence (no UI):

  ```markdown
  | | Before | After |
  | --- | --- | --- |
  | Dark | ![..](/uploads/..) | ![..](/uploads/..) |
  | Light | ![..](/uploads/..) | ![..](/uploads/..) |
  ```

- **Context**: Jira link, the trigger (Sentry/Chat/parent MR), the introducing commit and MR, the Kumo gap if any, and what is out of scope.
- **How to test**: where the change lives in the UI (localhost URL and the sidebar path to reach it), numbered steps, and the automated test that covers it.
- **Screenshots & Videos**: for UI proof, state that the screenshots come from a local build of this branch proxied to production (`localhost:<port>`) (before = `staging` code, after = this branch), using synthetic data.
- Reviewers: leave them empty, and skip `/request_review` lines even where Stratus's `pr` skill requires one. The user assigns reviewers. In the reply, name the code owners who must approve and offer `mr-review-rooms` for the ping.

Then add the MR URL as a comment on the Jira ticket (`jira_mcp_server_update_jira_ticket` with `comment`).

Done when the MR URL is returned, its title, labels, and squash settings are verified with `glab api projects/5762/merge_requests/<iid>`, and the Jira comment exists.

### Review bot

The `gsa_claude` bot reviews every push about a minute after the pipeline starts: one "OpenCode Code Review" summary note, then one `**[WARNING]**` note per finding. After opening the MR and after every later push:

1. Poll `glab api "projects/5762/merge_requests/<iid>/notes?sort=desc&per_page=30"` every 30 s, for up to 5 min (at most 10 iterations), until a `gsa_claude` "OpenCode Code Review" note newer than the push appears.
2. For each `gsa_claude` `[WARNING]` note newer than the push, verify the claim against the code. If it holds, fix it on the branch, push (which starts this loop again), reply with the commit SHA, and resolve the discussion thread. If it does not, reply in that discussion with the evidence (file:line, test output) and resolve the thread.

Done when every warning newer than the last push is fixed or answered and its bot thread is resolved. List them in the report.

## 6. Report

Reply with the ticket, MR link, the localhost URL and sidebar path for the change, how to test it, the review-bot warnings you fixed or answered, and any follow-ups. Spin follow-ups off with `spawn-tangent` only when the user asks.
