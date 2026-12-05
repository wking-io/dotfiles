---
name: todo
description: Personal to-do list of open work threads, with Apple Reminders for nudges. Use when the user asks to add, check off, update, list, or prioritize to-dos, asks "what am I working on", asks to be reminded about something, or asks to refresh the list from recent pi sessions.
---

# todo

The list is `~/todo/TODO.md`. It is the single source of truth. It holds the user's open
work, collapsed into threads (one item per piece of work, not per session or MR).

## Format

```md
- [ ] **Short imperative title** `short-id` due:2026-11-07 remind:2026-11-05T09:00
  - Context, links (MR !123, DESENG-123), and the next concrete step.
```

- Sections: `## Now` (active), `## Exploring` (research / ideas), `## Chores`, `## Done`.
- `id` is a short kebab-case handle the user can say ("check off lb-kumo").
- `due:` and `remind:` are optional; `remind:` means an Apple Reminder exists.
- Keep sub-bullets short and current. Replace stale status instead of appending history.

## Operations

- **Add**: put it in the right section, give it an id, and add a next step if one is known. Ask only if the section is unclear.
- **Check off**: change `[ ]` to `[x]`, move it to `## Done` with `(done YYYY-MM-DD)`, and complete
  any matching reminder: `~/.agents/skills/todo/remind.sh complete "<title>"`.
- **Update**: edit the item's sub-bullets in place.
- **List / "what's on my plate"**: summarize `## Now` first, then anything due or overdue. Don't dump the whole file unless asked.
- **Remind**: resolve relative times against `date` (local time zone), then run
  `~/.agents/skills/todo/remind.sh add "<title>" "YYYY-MM-DDTHH:MM" "<id>: <next step>"`
  and add `remind:` to the item. If the reminder isn't tied to an item, create it without editing the file.
  `remind.sh list` shows pending reminders. Reminders sync to the user's phone.
- **Refresh from sessions**: scan recent pi sessions in `~/.pi/agent/sessions/*/*.jsonl`: first user
  message, last assistant text, and DESENG / MR refs. Check MR state with
  `glab api "projects/5762/merge_requests/<iid>"` (stratus). Then merge the findings into existing
  items: close merged work, and add new threads. Never add one item per session.

## Rules

- Keep work data (ticket text, customer details) out of the dotfiles repo. The list lives in `~/todo/`, outside the repo.
- After any change, show the user the changed item(s), not the whole file.
