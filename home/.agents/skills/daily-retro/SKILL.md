---
name: daily-retro
description: End-of-day retro over the day's pi sessions. Mines prompts, corrections, tool errors, and skill usage; verifies earlier fixes; proposes and applies improvements to prompts, skills, AGENTS.md, and tools. Use when the user says "retro", "review today", or "end of day review".
argument-hint: "[YYYY-MM-DD | --days N | --all]"
---

# Daily retro

A _retro_ turns the day's sessions into a few concrete changes that make
tomorrow's sessions need fewer turns, corrections, and failed tool calls. It is a
loop: each run also checks whether earlier changes worked and tunes itself.

## State

All retro state lives in `RETRO_HOME` (default `~/.pi/agent/retro/`, local
only, because it quotes work content):

- `backlog.md`: every improvement ever proposed, with status. The single
  source of truth for what was tried. Format is in that file's header.
- `metrics.jsonl`: one line of daily metrics, written by the digest script.
- `reports/YYYY-MM-DD.md`: one report per run.
- `reminders.md`: items the user asked to be reminded of at the retro,
  open until they say done. Format is in that file's header.
- `blog-candidates.md`: work proposed for the internal design blog, with
  status, so a candidate is offered once. Format is in that file's header.

Changes themselves live in the dotfiles repo (`~/.dotfiles`), so every
applied improvement is a commit:

| Target | Path |
|---|---|
| Global agent rules | `~/.dotfiles/home/.pi/agent/AGENTS.md` |
| Skills | `~/.dotfiles/home/.agents/skills/<name>/` |
| Prompt templates (`/name` commands) | `~/.dotfiles/home/.pi/agent/prompts/<name>.md` |
| Extensions and guards | `~/.dotfiles/home/.pi/agent/extensions/` |
| Shell helpers | `~/.dotfiles/home/.config/fish/functions/` |
| Team repos (stratus, kumo) | propose only: draft the text, the user decides |

Read `~/.dotfiles/AGENTS.md` before editing dotfiles. Load `writing-for-agents`
before editing a skill or AGENTS.md.

## Steps

1. **Digest.** Run the script for the requested window (default today):

   ```sh
   python3 <skill-dir>/scripts/digest.py --record ${ARGS:-}  > /tmp/retro-digest.md
   ```

   Read the whole digest. Done when you have read every section; if it is
   large, read it in chunks rather than sampling.

2. **Load memory.** Read `backlog.md`, `blog-candidates.md`, `reminders.md`
   and the last 7 lines of `metrics.jsonl`. List every open reminder under
   the report's `## Reminders` heading, and as a Done / Keep `choice` row on
   the decision page; tick the ones the user marks Done.
   Also read the newest `~/.local/state/worktree-sweep/*.md` (the nightly
   worktree sweep). In the report, list the worktrees it removed, and flag kept
   ones that look abandoned (closed without merging, or no MR and idle) for
   the user to decide. Never remove them yourself.
   Run `memwatch report` (today so far; also `memwatch report <previous
   workday>` if that day has no `.md` yet in `~/.local/state/memwatch/`). In
   the report, name the top three memory users by GB-hours and anything under
   "Kept growing", and tie each to the worktree or task behind it. Propose a fix
   only when one worktree or tool is clearly at fault.
   Run `stratus-prod --auth-report` (today's sign-in events per local Dash
   server). Report how many times the user had to sign in, and whether any
   "session expired" closely followed a "renewed cookie" on another server: that
   would mean production rejects the old cookie after renewing it, which only
   the team's proxy can fix (propose it upstream; see UI-7561).
   Done when you know every item that is `applied` (needs verifying) and
   every item that is `rejected` (never re-propose it unless the evidence is
   new and you say so).

3. **Verify applied items.** For each `applied` item, check its _watch_
   signal against today's digest (did the friction recur? was the new skill or
   template used?). For signals the digest doesn't count, `python3 <skill-dir>/scripts/grep.py
   cmd|user|result|asst '<regex>'` searches the day's tool calls, prompts, results or replies. Update its status: `verified` after 3 active days without
   recurrence, `regressed` if it recurred (note the session and why), else
   leave `applied` and append today's observation. Done when every applied
   item has a dated observation line.

4. **Find friction.** Work through every lens in
   [`references/lenses.md`](references/lenses.md) against the digest. For any
   signal you can't judge from the digest alone, open the session file it
   names and read around the timestamp
   (`python3 <skill-dir>/scripts/context.py <session-id> "<prompt text>"`). A
   session marked "resumed from" still ran the skills and extensions from the
   day it started, so rule out staleness before blaming a skill. For guard
   blocks, `python3 <skill-dir>/scripts/replay-guard-blocks.py [--full]`
   shows which of the day's blocked commands the current deployment guard
   still blocks. Record each
   finding with evidence
   (session name or file, time, quote or error). Done when every lens has
   either findings or an explicit "nothing today".

5. **Propose.** Turn findings into at most 5 new backlog items, ranked by
   _leverage_: (how often it recurs × turns or minutes it costs) ÷ effort.
   Merge with an existing item when it is the same root cause; bump its
   count instead of adding a duplicate. Each item names the smallest change
   that removes the friction, its target path, and a watch signal the
   digest can observe. Done when each new item has all fields from the
   backlog format.
   The backlog holds process changes only (prompts, skills, tools, rules).
   Work state (an MR to land, a branch to rebase, a ticket to close, a
   project decision) belongs to bento: list it under the report's `## Work
   for bento` heading, where the 16:30 `bento-wrap` picks it up.

6. **Report.** Write `reports/YYYY-MM-DD.md`: metrics vs the 7-day trend,
   verification results, ranked proposals, design blog candidates (lens 8),
   and a short "what went well" (patterns worth keeping). Append new blog
   candidates to `blog-candidates.md` as `proposed`. Then publish the report
   as a decision page (`decision-page` skill) at
   `reports/YYYY-MM-DD.json`: metrics as `stats`, one `choice` row per
   proposal (Apply / Reject / Later, id = backlog id) and per blog candidate
   (Draft / Decline / Later), the kept worktrees that look abandoned as a
   `checks` row, and the rest as context rows. Give the user the URL in one
   line. Done when the answers JSON exists.

7. **Apply.** For each approved item, make the change at its target path,
   test what is testable (run the script, `/reload`-able syntax, extension
   tests in `~/.dotfiles/home/.pi` via `npm run check`), and commit in
   `~/.dotfiles` with `Retro: <summary>`. Push only when the user asks. Mark
   items `applied` with the commit sha and date; mark declined ones
   `rejected` with the user's reason. Large changes (a new extension, team
   repo work) go to a background tab via `spawn-tangent` instead.
   For each approved blog candidate, write a brief (sources, kind, what the
   post or prototype should show, the closest existing sibling in the blog)
   and hand it to the orchestrator of the `design-blog` Rex session when
   `rex window ls -s design-blog` finds one, else via `spawn-tangent`. The
   draft lives on its own worktree branch; a post keeps `pubDate` empty so it
   shows only in dev. Pushing and MRs wait for the user. Mark the candidate
   `drafting`, or `declined` with the user's reason.
   Then bring running pi tabs up to date: pi processes keep the skills and
   extensions they started with, so a fix lands only after `/reload`. For
   each block in `rex window ls -s "$REX_SESSION" --json`, capture it
   (`rex capture -b <block> --trim`). It is an _idle pi pane_ when
   the footer shows a pi status line (`…/400k (auto)`), no spinner line
   (braille `⠋⠙⠹…`) sits above the editor, and the editor line between the
   last two rules is empty. The pinned-URLs widget can push the editor 10+
   lines above the bottom, so find the rules rather than taking the last few lines. Send idle panes `rex send -b <block> $'/reload\r'`
   and confirm "Reloaded … extensions, skills" in a fresh capture; list busy
   panes in the report so the user can reload them later. Done when every
   proposal has a final status in `backlog.md` and every idle pi pane has
   reloaded.

8. **Retro the retro.** Note where this run was slow or blind: a heuristic
   in `digest.py` that flagged noise or missed a real correction, a lens that
   found nothing for a week, a step you had to improvise. Fix the script or
   lenses directly (they are in this skill's directory), log the change as a
   backlog item with target `daily-retro`, and commit. Done when you have
   either made one such fix or written "no retro changes" in the report.

## Guardrails

- Evidence over impressions: every proposal cites at least one session and
  timestamp. One-off annoyances wait until they recur, unless they are a
  broken tool.
- Prefer the smallest durable change: a sharper skill description before a new
  skill, a prompt template before a skill, a rule in AGENTS.md before an
  extension.
- Prune as well as add. A rule that never fires or a skill nobody loads for
  two weeks is a candidate for removal; propose that too.
- Quote secrets and customer data only as redacted placeholders in reports.
