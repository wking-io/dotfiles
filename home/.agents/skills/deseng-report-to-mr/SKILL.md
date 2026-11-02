---
name: deseng-report-to-mr
description: Turn a Dash UI bug report (Google Chat thread, linked post, or screenshot) into a diagnosis and fix, then ship it through deseng-ship as a DESENG ticket and MR.
argument-hint: "Chat thread URL or report description"
disable-model-invocation: true
---

# DESENG report → MR

Run in the Stratus repo. Each phase ends on a checkable criterion; finish it before starting the next. This skill covers reading and diagnosing the report; `deseng-ship` owns the ticket, branch, screenshots, and MR. Load `repo-validation` from `.opencode/skills/` for phase 3.

Use **synthetic data** in all artifacts (ticket, commit, screenshots, MR). External reports often show real emails, account names, and hostnames: describe them, never attach them.

## 1. Read the report

- Google Chat: call `google_workspace_mcp_chat_get_thread({ threadUrl })` through `mcp__cf_portal__portal_codemode_execute`. Pass the full `chat.google.com/room/...` URL as `threadUrl`.
- X/Twitter links: `curl -s https://api.fxtwitter.com/<user>/status/<id>` returns text and media URLs. Download each image and view it with `read`.

Done when you can list every distinct symptom in the report, each tied to a page and component.

## 2. Diagnose

For each symptom, find the rendering component (`rg` the visible copy), then `git log` it and the shared style entry points:

- `src/apps/dash/react/common/styles/styles.css`: Dash **omits Tailwind preflight**. Bare native elements (`button`, `input`, `fieldset`) keep browser defaults unless something resets them.
- `src/apps/dash/startup/initStyles.ts`: legacy `@layer cf` base rules, for example `button { border: none }` only.
- Kumo version bumps: diff the published tarballs (`npm pack @cloudflare/kumo@X`) and read `CHANGELOG.md`.

Reproduce rather than guess. The fastest check is to render the component's real markup against the live production stylesheet with [`scripts/render-with-prod-css.sh`](scripts/render-with-prod-css.sh), in `dark` and `light`. Its output is a **simulated render**: use it for diagnosis only, never as MR screenshots. Find the introducing commit with `git log -L '/function Name/,/^}/:<file>'`.

Done when each symptom is **reproduced** (with the cause and the introducing commit) or **unreproduced** (with what was ruled out and what info is needed, such as browser and extensions). Present this to the user and agree on the fix approach before editing. Prefer a supported Kumo path; when the call site needs something Kumo cannot express, match the nearest sibling component's pattern and note the Kumo gap.

## 3. Fix and validate

Make the smallest change. Run the owning test runner plus `oxfmt --check` and `pnpm lint:oxlint` on the touched files, per `repo-validation`.

Done when the related tests pass and the format and lint checks are clean.

## 4. Ship

Follow the `deseng-ship` skill from its phase 2 (this skill already confirmed the fix). Put the Chat `[Thread|url]` in the ticket's Context, and list unreproduced symptoms under Out of scope with their next step.

Done when `deseng-ship` reports the ticket and MR.
