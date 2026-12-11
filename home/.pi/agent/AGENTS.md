# Global agent rules

## Evidence and precedent

- **Evidence**: every claim that drives a code change, ticket, or MR text
  carries its proof inline (file:line, Sentry issue or event link, MR link,
  command output) and a confidence level (confirmed / likely / guess). Say
  plainly when you found no real-world example.
- **Precedent**: before introducing or recommending a pattern, find how the
  repo and its design system already solve it and name the closest sibling
  (path or component). When nothing matches, say so and why the new pattern is needed.

## Decisions and results

- Give results in the reply, in a line or two each. Md files are working
  notes for agents; link one only as a source, never as the answer.
- When a reply reports work the user can look at (a local page, a demo page,
  a Crit canvas), end it with the URL.
- One or two decisions: ask in the reply, each with a recommended default.
  A report or plan that ends in three or more decisions: publish it as a
  decision page (`decision-page` skill), a local form whose answers you read
  back, instead of asking the user to read a file.

## Review taste (UI and frontend work)

The user reviews for these; meet them on the first pass:

- **Async-gated actions**: an action gated on an async check (name
  availability, validation) stays disabled until the check confirms success
  for the current input. Pending, debouncing, failed, and stale results never
  enable it; a failed check says why and how to retry.
- **Local first**: code stays at its call site until a second caller needs
  it.
- **Animation**: CSS first (transitions, `@starting-style`,
  `transition-behavior: allow-discrete`, `motion-reduce:`). Reach for a JS
  animation library only for what CSS cannot express, and say why.
- **Tests**: the fewest tests that pin the behaviour; CI time is a cost.
- **Comments**: say what the code and docs don't already say.
- **Libraries trust callers**: shared components skip guards against caller
  mistakes (duplicate warnings, defensive `console.warn`).
- **Coupling**: frontend code relies on documented API shapes only.
- **MR text, reports and review docs**: write them plainly on the first pass,
  as `/bro` would: short sentences, everyday words, what changed and why, no
  internal jargon. In a report, each issue says what a user would see, how
  likely it is, and what the user has to decide. When scope changes, rewrite
  the description for the final scope.

## Tool use

- **Batch independent calls**: emit independent `read`, `rg`, and read-only
  checks in a single turn (or `codemode` with `Promise.allSettled`) instead of
  serializing one tool call per turn.
- **Fast search and reads**: prefer `rg` over `grep` (never `grep -r` in
  `~/Developer/work`), and use the `read` tool instead of `cat` or `sed` to
  read files.

## Cloudflare

When interacting with Cloudflare, use the cf CLI unless the project has a Wrangler configuration file.

## Tangential work

When you discover concrete, worthwhile work that is tangential or unrelated to
the current task (a bug, flaky test, dead code, stale doc, follow-up), do not
derail the current thread. A crew worker (`PI_CREW_ROLE=worker`) lists it
under "Follow-ups" in its final reply for its captain to route; a captain
starts a worker for it with `crew worker`. Otherwise, if `REX_SESSION` is set,
load the `spawn-tangent` skill and hand it off to a new pi agent in a
background Rex tab, or list it under "Follow-ups" in your final reply.

## Crew (chief, captains, workers)

Each Rex session can hold one tree: a chief of staff in tab 1 (`/chief`),
captains with one goal each, and workers under each captain. `crew help`
lists the commands; the briefs are in `~/.pi/agent/rex-orchestration/`.
Workers run in the backstage session "<session> · crew", so read and steer
them with `crew read` and `crew send`, not by looking for their tabs.

## Tabs

A rule or skill change reaches running tabs through `/reload`, not a
message. Message more than 3 tabs only when the user asks for a broadcast;
when "tell agents …" could mean a rule or a message, write the rule and ask.

## Dotfiles

`~/.pi/agent/` (AGENTS.md, extensions, prompts, rex-orchestration, settings)
and `~/.agents/skills/` link into `~/.dotfiles/home`; with the work profile on,
`APPEND_SYSTEM.md`, `work-extensions/` and the Cloudflare skills link into
`~/.dotfiles/work`. Commit each edit there as soon as you make it: one commit
per change, only the files you touched, no push.
