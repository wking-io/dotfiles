---
name: mr-review-rooms
description: Find the Google Chat rooms for the code-owner teams on a GitLab MR and draft a review-request message for each. Use when the user gives an MR/PR number or URL and asks where to ask for review, which teams own it, or to write or post a review ping.
---

# MR review rooms

Input: a GitLab MR number or URL. Default project: `cloudflare/fe/stratus`.
Output: a table of owner group → files → chat room, plus a message to paste into each room.

All upstream calls go through `mcp__cf_portal__portal_codemode_execute` (from a
`codemode` script). Its tools take `{query: {...}}` for GitLab and flat args for
the rest. Results come back as `[{type:"text", text}]`, so parse `text`.

## 1. Changed files

```js
codemode.gitlab_mcp_server_get_mr({query:{project_id, merge_request_iid}})
```

Keep `source_branch`, `diff_refs.base_sha`, `reviewers`, `title`, and `description`.
If the repo is checked out locally (stratus is at `~/Developer/work/stratus`), this is the fastest reliable way to list the files:

```bash
git fetch -q origin <source_branch>
git diff --name-only <base_sha> FETCH_HEAD
git show FETCH_HEAD:CODEOWNERS > /tmp/co.txt
```

Otherwise use `gitlab_mcp_server_get_mr_diffs` and `get_file_contents` for `CODEOWNERS` at the source branch.
Done when every changed path is listed.

## 2. Resolve code owners

Use the GitLab CODEOWNERS semantics:

- A `[Section Name][N] @default-owners` header starts a section. It runs until the next header. Lines before the first header belong to the unnamed default section.
- Inside a section, the **last** matching pattern wins.
- A pattern with no owners of its own inherits the section's default owners. A pattern with explicit owners uses those owners instead, even inside a named section. In stratus, for example, `/pages/magic/` sits inside `[Blocks and Blocks Docs]` and is owned by `@cloudflare/sui`.
- Each section is evaluated separately, so one file can need approval from several sections.
- Skip `@cloudflare/ui-break-glass`, which is the platform override and never the team to ask.

Done when every changed file is mapped to its owner groups, or marked "no owner". Note which owners are already reviewers on the MR. A section owned by named individuals rather than a team usually has no room; say so, and point out if a current reviewer already covers it.

## 3. Team → chat room

Team rooms live in the Backstage team-definition repo (`backstage-entities`), not in Chat search. The GitLab group slug (`@cloudflare/sui`) usually matches the Backstage group `name`.

```js
codemode.sourcebot_prod_mcp_server_sourcebot_search_code({query:'repo:backstage-entities file:group/team/<slug>'})
codemode.sourcebot_prod_mcp_server_sourcebot_get_file_source({repo:'gitlab.cfdata.org/cloudflare/backstage/backstage-entities', path:'group/team/<slug>.yaml'})
```

In the file, look for `cloudflare.com/google-chat-space-id` or a `links[]` entry with `chat.google.com/room/<id>`. Prefer the general or "open chat" room over `google-chat-escalations-space-id`.
If the slug doesn't match a file, search by the CODEOWNERS section title or the team's display name. If that matches several sub-teams (r2-gateway, r2-storage, …), pick the one the section title names.
If the team has no room, follow `spec.parent` up the tree until you find one, and say that you did.

To check membership, run `google_workspace_mcp_chat_list_spaces`. If the room isn't listed, the user has to join it before posting. `chat_get_space` returns 403 for rooms the user isn't in. That means "not a member", not "room doesn't exist".

Done when every owner team has a room URL or an explicit "none found" with what you searched.

## 4. Message

Use the user's wording if they gave any, character for character. You may suggest a tightened version separately, but never replace theirs.
Otherwise draft a short, casual ping in this shape:

```
Hey 👋 I need help with a review on this MR: <MR URL>

<one-line TL;DR of the change from the MR description, in plain words>. Happy to answer questions.
```

Tailor it per room only when it helps the reviewer, e.g. name the files that team owns.

## 5. Deliver

The portal's Google Workspace Chat tools are read-only. Before saying you can't post, search for a send/create-message tool (`portal_codemode_search` filtering on `chat_`) in case one has been added since. If there isn't one, give the user the room links and a fenced, paste-ready message for each room. Flag any rooms they need to join first.
