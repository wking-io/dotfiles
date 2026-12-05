---
name: cf-portal
description: Call Cloudflare internal services (Sentry, GitLab, Jira, Confluence, Google Chat, Sourcebot, Prometheus) through the cf-portal MCP from codemode, and use `glab api` against gitlab.cfdata.org. Use before the first cf-portal or `glab api` call in a session, or when either fails.
---

# cf-portal and glab

## cf-portal from codemode

Two tools, and both take **`{ code }`**: a JavaScript async arrow function as a string. Neither takes `{ query }`.

1. **Discover** names and schemas with `portal_codemode_search`. `codemode.tools()` exists only here:

   ```js
   const r = await tools.mcp__cf_portal__portal_codemode_search({ code: `async () => {
     const t = await codemode.tools();
     return t.filter(t => t.name.startsWith("sentry_")).map(t => ({ name: t.name, params: Object.keys(t.inputSchema.properties || {}) }));
   }` });
   ```

2. **Execute** with `portal_codemode_execute`, calling `codemode.<name>(args)` inside the string.

Limits that shape every call:

- **Output is cut at ~24k characters** and ends with `--- TRUNCATED ---`. `JSON.parse` on that text fails ("Bad control character … position 24000"). Filter and project *inside* the portal script (return only the fields you need, slice arrays) so the result stays well under 24k. When you need more, page through several calls.
- **60 s timeout per MCP call.** Keep each execute to one or two upstream lookups; fetch several Sentry issues in separate calls (or `Promise.all` over a few inside one call), never a whole list of issues with all their events in one call.
- **At most 4 upstream calls run concurrently** inside one execute.
- Return a plain object from the portal script. Parse the outer result with `JSON.parse(r.content[0].text)` only after checking it doesn't contain `--- TRUNCATED ---`.

## glab api (gitlab.cfdata.org)

- Run it from a gitlab.cfdata.org checkout, or pass `--hostname gitlab.cfdata.org`; elsewhere glab defaults to gitlab.com. Stratus is project `5762`.
- **Array and nested fields**: `-f 'reviewer_ids[]=1'` and `-f 'position[position_type]=text'` are rejected ("a field name containing a bracket is not supported"). Send JSON instead: `-F 'reviewer_ids=[4529,18212]'`, or write the body to a file and pass `--input body.json -H 'Content-Type: application/json'`.
- **Uploads**: `glab api -F file=@x.png` is not multipart. Use `deseng-ship`'s `scripts/upload-to-gitlab.sh`.
- **Errors aren't JSON**: a 404 prints `glab: 404 … Not Found` and parsing it raises a traceback. Pipe to `jq` (clear error, non-zero exit) or check the exit code before parsing.
- **Expired token (`401` / `invalid_token`)**: do not retry `glab` — switch immediately to `cf-portal` GitLab MCP tools for the rest of the task and tell the user to run `glab auth login --hostname gitlab.cfdata.org`.

## macOS shell

`timeout` and `gtimeout` aren't installed. Use the bash tool's `timeout` parameter, or `cloudflared access curl --max-time N` for HTTP.
