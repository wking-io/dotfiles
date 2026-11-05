# Retro lenses

Apply every lens to the digest. Each lens names what to look for, where the
digest shows it, and the usual fix.

## 1. Repeated asks → templates and skills

Digest: "Repeated asks across sessions", plus long hand-written steers that
reappear with small edits (the user pasting the same instructions into several
tabs).

- Same intent 3+ times → a prompt template (`/name`) if it is just words, a
  skill if it needs steps, scripts, or branching.
- An existing skill covers it but was not loaded → sharpen its description
  with the user's actual words as the trigger.

## 2. Corrections → rules and defaults

Digest: "Correction-like prompts". Read each in context; drop false positives.

Look for the agent having to be told something it could have known:

- **Evidence**: "how sure are you", "do you have proof", "is this a real
  example". Fix: a rule to cite evidence and confidence up front.
- **Precedent**: "is this the Kumo/common pattern", "is this normal across
  the repo". Fix: a rule to check precedent before proposing a pattern.
- **Scope and taste**: tests trimmed, comments condensed, descriptions
  rewritten, MRs closed for design reasons. Fix: record the preference where
  that kind of work happens (a project skill, or AGENTS.md).
- **Environment**: wrong account, wrong server, wrong directory. Fix: put
  the default in the skill or AGENTS.md that runs that step.

## 3. Tool friction → tools and cheat sheets

Digest: "Tool error clusters" and "Guard blocks".

- A cluster of 3+ identical errors is a tooling bug or a missing
  cheat-sheet line: wrong argument shape, missing binary, a timeout,
  truncated output, a guard blocking harmless commands.
- Fix at the root (config, install, guard logic) before adding instructions
  to work around it.
- Ignore exit-code-1 results from `grep`/`ls` probes; they are expected.

## 4. Turn cost → process

Digest: per-session prompt lists and durations.

- Long chains of short follow-ups on one deliverable ("shorten it", "update
  the screenshot", "now fix CI") show where the first pass misses a standard.
  Write the standard into the skill that produced the deliverable.
- Auth and access detours (logins, missing permissions) that recur: script
  the check or document the path once.
- Compactions mid-task: was the task too big for one session? Should it have
  been split into tangents?

## 5. Orchestration → fleet hygiene

Digest: sessions named with tangent slugs, parent prompts like "check in on
child tabs", "close tabs whose MR merged".

- Status roll-ups the user asks for by hand → a template or skill.
- Tangents that duplicated each other or the parent → sharpen the brief
  template in `spawn-tangent`.

## 6. Skill and rule usage → pruning

Digest: "Skill usage". Skills with `disable-model-invocation: true` show up
only through `/skill:` commands, so zero model loads is expected for them.

- Model-invocable skill with 0 loads over 2+ weeks while matching work
  happened → sharpen description; if no matching work, propose removal.
- AGENTS.md rules that no session needed → propose removal.
- Skills living outside `~/.dotfiles` (real directories in `~/.agents/skills`)
  → move into dotfiles per `~/.dotfiles/AGENTS.md`.

## 7. What went well

Find one or two moves worth keeping (a brief that let a tangent finish with
no follow-ups, a first-pass MR that needed no edits). Note what made them work
so proposals don't regress them.

## 8. Design blog candidates → posts and prototypes

The internal design blog (`gitlab.cfdata.org/nanda/design-blog`, local
`~/Developer/work/design-blog`, `.bare` worktree layout) shares design work
with other designers in two forms:

- **Post**: `src/blog/<slug>/index.mdx`, a write-up of a decision, approach
  or lesson. Examples: `2026-09-17-instant-dash-navigations`,
  `consolidating-versions-deployments-and-previews`.
- **Prototype**: `src/prototypes/<slug>/`, an interactive Kumo piece in the
  feed. Examples: `worker-issues-tab`, `dlp-empty-state-loading`, and the
  user's "Disabled state previews": a before/after slider of the Workers
  Issues enable cover, built from staging vs the !47971 change.

Digest: sessions that shipped or explored visible UI, plus the window's MRs:
`glab api --hostname gitlab.cfdata.org "merge_requests?author_username=wking&state=all&updated_after=<window start>&per_page=100"`.

Look for work a designer on another team would want to see:

- A visible UI change with real before/after screenshots (deseng-ship MRs)
  → a before/after prototype.
- A pattern decided, or an inventory across Dash (for example the audit
  that found six different gated-state patterns) → a post.
- A Crit prototype or design exploration with an open question → a
  prototype that asks for feedback.
- A migration or improvement with a lesson others can reuse (Kumo card
  migrations, navigation speed) → a post.

Bug fixes with no visible change, and tooling or infra work, stay out unless
they change how designers work.

Before proposing, check the blog's current content
(`git -C ~/Developer/work/design-blog/main fetch -q && git -C ~/Developer/work/design-blog/main ls-tree --name-only origin/main src/blog/ src/prototypes/`)
and `blog-candidates.md` in `RETRO_HOME`, so each candidate is new.

Each candidate records: title, kind (post | prototype), one line on why
another designer cares, sources (session and time, MR link, screenshot or
Crit link), and what is ready vs missing. At most 3 per run; "nothing today"
is a valid result.
