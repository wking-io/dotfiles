---
name: decision-page
description: Publish a report that ends in decisions as a local Kumo form page (styled like a Dash settings page) and read the user's answers back as JSON. Use when a report, plan, retro, audit or cleanup needs three or more decisions from the user, or when the user asks for a form or page to answer on instead of an md file.
---

# Decision page

The user doesn't want to read md files to find what needs deciding. When a
report ends in three or more decisions, write it as a decision page. For one
or two, ask in the reply, each with a recommended default.

Tool: `~/Developer/personal/decision-page` (Vite + React + Kumo; the page
mirrors Stratus's Header, MetricGroup, PageSettings and unsaved-changes
blocks). Schema: `src/types.ts` in that repo. Read it before writing a report.

## Steps

1. **Write the report JSON** next to the work it belongs to (for example
   `~/.pi/agent/retro/reports/<date>-<topic>.json`, or the project's folder;
   not the repo). Put the decisions first and context after them:
   - `title`, a one-or-two-sentence `description`, and up to 6 `stats`.
   - `sections[].cards[].rows[]`. Each decision is a `choice` row with a
     stable `id`, a short `label`, a `body` saying what it is, where it
     stands and why you recommend what you do, plus `options` and
     `recommended`. Keep options to 2–4 short labels; the card
     `description` says what each one does.
   - Use `checks` for "pick any", `note` for free text (add one "Anything
     else" note), `text`, `list` and `details` for context. Strings accept
     `` `code` ``, `**bold**` and `[links](url)`.
   - Every claim follows the evidence rule (file, MR or session, plus a
     confidence level where it matters).
2. **Open it**: `~/Developer/personal/decision-page/bin/decision-page.mjs open <report.json>`.
   It starts a background server, opens the browser, and prints the URL and
   the answers path (`<report>-answers.json`). Give the user the URL in one
   line and end your turn. Run `open` from your own bash tool (it reads
   `$PI_SESSION_ID`): the `decision-page-inbox` extension then sends you a
   message when the user submits, so they don't have to come back and say so.
3. **Read the answers** when that message arrives (or the user says they
   submitted): read the answers
   JSON (`choices[id].value`/`.note`, `checks`, `notes`). Notes can change
   an answer, so read them all. Confirm anything destructive (deleting,
   closing, force-pushing) in the reply before you act, then do it.
4. **Stop the server** when done: `decision-page.mjs stop <report.json>`.

If the page fails to load, run `pnpm install` in the repo, then open it again.
