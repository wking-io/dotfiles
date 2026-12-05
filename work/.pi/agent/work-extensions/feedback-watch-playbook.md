# Dashboard Feedback Watch Playbook

This playbook runs on every `/feedback-watch` tick (every 10 min during Mon–Fri 8:00–18:00 local time; the first tick each morning automatically scans everything since `lastCheckedAt` from the previous day).

## State & Board
- State file: `/Users/wking/.pi/agent/feedback-watch.json`
- GChat space: `spaces/AAAAbHbK_oI` (`Dashboard Feedback/Issues (dash.cloudflare.com)`)
- tldraw office board: `Dashboard Feedback Triage.tldraw`
  - `boardDocId` in `feedback-watch.json`
  - Re-read `port` and `token` from `/Users/wking/Library/Application Support/tldraw/server.json` on each shell call (see `~/.pi/agent/skills/tldraw-offline/SKILL.md`).

## Cycle steps
1. **Read state** from `/Users/wking/.pi/agent/feedback-watch.json`. Record `scanStartedAt = new Date().toISOString()`.
2. **Fetch recent GChat messages** from `spaces/AAAAbHbK_oI` using `cf-portal` (`google_workspace_mcp_chat_get_messages` with `after: state.lastCheckedAt` and `newestFirst: true`, `maxResults: 50`).
   - Group messages by thread ID (`thread.name.split('/').pop()`).
   - Skip threads already in `state.seenThreads`.
3. **For each new thread**, fetch the full thread (`google_workspace_mcp_chat_get_thread`) and check:
   - **Already claimed?** Look for replies saying someone is on it ("on it", "taking a look", "looking into it", assigned Jira ticket, linked GitLab MR, or already fixed). If claimed, mark in `seenThreads` as `status: "claimed"` and skip.
   - **Open MR exists?** Search `cloudflare/fe/stratus` open MRs via `cf-portal` GitLab (`state: "opened"`) using 2–3 distinctive keywords from the report. If an open MR already addresses it, mark in `seenThreads` as `status: "existing-mr"` and skip.
   - **Not an actionable Stratus bug?** Pure UX/product discussions, questions unrelated to Dash code, or external backend outages with no UI bug → mark `status: "skipped"` with reason.
4. **For each unclaimed, actionable Stratus issue:**
   - **Add Issue card on tldraw board** at `x: 0, y: state.nextRowY` (`w: 380, h: 240`, `color: "light-blue"`, `fill: "solid"`, `size: "s"`, `align: "start"`, `verticalAlign: "start"`, ID `createShapeId("issue-" + threadId)`), with title, reporter, date, GChat thread URL, and summary. Save doc (`await helpers.saveDoc()`).
   - **Spawn a worker tab** in Rex session `bugs` (`cloudflare/gemini-4-neon:medium`) via a task file in `~/.pi/agent/rex-orchestration/tasks/feedback-<threadId>.md` with `PI_PARENT_SESSION="$PI_SESSION_ID"` and `PI_WORKER_NAME="fb-<short-slug>"`.
   - The worker task instructs it to:
     1. Work in an isolated Stratus worktree off `origin/staging`.
     2. Diagnose the issue with `file:line` evidence (and check recent git history if relevant).
     3. Add a **Findings** card on `Dashboard Feedback Triage.tldraw` at `x: 460, y: rowY` (`color: "yellow"`, ID `createShapeId("findings-" + threadId)`), connected with a bound arrow from `shape:issue-<threadId>`, and save the doc.
     4. **Immediately report diagnosis** (or if real bug, notify the orchestrator / trigger a macOS desktop notification via `osascript -e 'display notification "..." with title "Dashboard Feedback" sound name "Glass"'`) so Will can reply and claim it in GChat!
     5. If it's a real bug: fix it, add focused tests, capture before/after screenshots (`deseng-ship`), create a DESENG Jira ticket + **ready-for-review (non-draft) GitLab MR with NO reviewers**, then **automatically shepherd AI code review comments and CI checks (`mr-shepherd` skill)** until CI is green, zero open threads, and ready for human approval & merge.
     6. Add an **MR** card on `Dashboard Feedback Triage.tldraw` at `x: 920, y: rowY` (`color: "light-green"`, ID `createShapeId("mr-" + threadId)`), connected with a bound arrow from `shape:findings-<threadId>`, with MR URL, Jira URL, and CI status, and save the doc.
   - Record the thread in `state.seenThreads[threadId]` (`status: "investigating"`, `worker`, `rowY`) and increment `state.nextRowY += 280`.
5. **Update `state.lastCheckedAt = scanStartedAt`** and write `/Users/wking/.pi/agent/feedback-watch.json`.
6. **Reply concisely** (1–3 lines): threads scanned, any newly added to the whiteboard & spawned, or "No new unclaimed issues."

## When a feedback worker pings back with a confirmed diagnosis
- Trigger a macOS notification (`osascript -e 'display notification "<short summary>" with title "Claim in Dashboard Feedback" sound name "Glass"'`).
- Reply to Will with the GChat thread link, one-line diagnosis, and a short copy-pasteable claim reply for the channel.
