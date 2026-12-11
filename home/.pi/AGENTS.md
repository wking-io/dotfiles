# PI AGENT WORKSPACE

**Generated:** 2026-05-09T00:00:00Z
**Commit:** 871ce6f

npm workspace for pi agent extensions. TypeScript, ESM-only.

## STRUCTURE

```
.pi/
├── package.json          # Workspace root: workspaces = ["agent/extensions/*"]
├── tsconfig.json         # Strict, bundler mode, ESNext, noEmit
├── agent/
│   ├── settings.json     # Provider, model, theme, packages, interview config
│   ├── cloak.json        # Secret masking patterns for agent output
│   ├── mcp.json          # MCP servers for every profile; OAuth tokens live in ignored mcp-auth.json
│   └── extensions/       # Local TypeScript extensions
│       ├── private-gateway/      # Private inference gateway providers (auth, catalog, dispatch)
│       ├── pi-skill-toggle/      # Skill discovery, toggle UI, frontmatter patching
│       ├── save-md/              # Save assistant responses as Markdown
│       ├── pi-cloak/             # Secret cloaking extension
│       ├── git-interceptor.ts    # Standalone: git command interception
│       ├── whimsical.ts          # Standalone: whimsical diagram integration
│       └── web-tools.json        # Helium browser profile config
```

Skills live in `home/.agents/skills/` and stow to `~/.agents/skills/`. Do not copy them here.

Cloudflare-only pi config is in `work/.pi/agent/` and stowed on the work profile (see the root AGENTS.md → WORK PROFILE): `APPEND_SYSTEM.md` (work rules), `private-gateway.json`, and `work-extensions/` (cf-portal MCP, stratus-prod, feedback-watch, cfpaste). `work-extensions/` has its own `package.json`; run `npm install && npm run check` there for its typecheck and tests.

## WHERE TO LOOK

| Task | Location |
|------|----------|
| Change default model/provider | `agent/settings.json` |
| Add pi package | `agent/settings.json` → `packages[]` |
| Create extension | `agent/extensions/<name>/` with `package.json` |
| Create standalone extension | `agent/extensions/<name>.ts` |
| Create skill | `home/.agents/skills/<name>/SKILL.md` |
| Secret masking | `agent/cloak.json` |
| Chief / captain / worker briefs | `agent/rex-orchestration/{chief,captain,worker}.md` |
| Crew CLI (spawn, backstage workers, status, decisions, board) | `home/.local/bin/crew` (`crew help`) |
| Crew model tiers | `~/.pi/agent/crew-tiers.local.json` (untracked; copy `agent/rex-orchestration/crew-tiers.example.json`) |
| Pi Web Tools source | `~/Code/personal/pi-web-tools` |
| Type-check and test local packages | `npm run check` (from .pi root) |

## CONVENTIONS

- Extensions as npm workspace packages: each has own `package.json`
- Standalone extensions: single `.ts` file in `extensions/`
- Skills: `SKILL.md` as entry under `home/.agents/skills/`, optional bundled resources
- ESM only: `"type": "module"` everywhere
- Dependencies: `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui`
- TypeScript strict mode: `noUncheckedIndexedAccess`, `noImplicitOverride`

## ANTI-PATTERNS

- Installing deps at workspace root for extension-specific needs (use per-package)
- Committing `node_modules/` (gitignored per-extension)
- Running `npm install` in `~/.pi` while it is a real directory: pi resolves extension imports from their real path under `home/.pi`, so deps must be in `home/.pi/node_modules` (`~/.pi/node_modules` is a stow link). `dot init`/`dot update` handle this via `__install_pi_extension_deps`
- Letting `@earendil-works/*` in `package.json` lag the installed pi version; bump them together and run `npm run check`
- Editing `agent/settings.json` outside dotfiles repo (stow overwrites)
- Adding runtime state files to git (most of `agent/*` is gitignored, only extensions/settings un-ignored)
- Duplicating skills under `agent/skills/` — they belong in `home/.agents/skills/`
- Writing any model ID from a local `private-gateway` overlay into tests, fixtures, docs, examples, source comments, tracked configuration, or any other version-controlled file. Overlay models are internal/private; use public catalog models or generic placeholders in tracked artifacts.

## KEY SETTINGS

```jsonc
// agent/settings.json
{
  "defaultProvider": "<private-provider-id>",
  "defaultModel": "<private-model-id>",
  "defaultThinkingLevel": "high",
  "theme": "ember-hollow",
  "packages": ["npm:pi-extmgr", "npm:@plannotator/pi-extension"]
}
```

## GITIGNORE PATTERN

Most of `agent/` is gitignored by default. Tracked files are explicitly un-ignored:
- `agent/settings.json`, `agent/cloak.json`, `agent/tsconfig.json`, `agent/package.json`
- `agent/mcp.json` (credential-free; never add tokens or overlay model IDs)
- `agent/extensions/**` (but `node_modules/` within are re-ignored)
- `agent/themes/*.json`

## NOTES

- Pi Web Tools is installed from `git:github.com/dmmulroy/pi-web-tools`; `web-tools.json` is only Helium browser profile config
- private-gateway supports native pi `/login` + importing existing OpenCode auth
- Cloudflare auth on a new machine (after `dot work enable`): inside pi run `/mcp login cf-portal` (cf-portal is registered by an extension, so shell `pi mcp login` does not see it), `/login` → Cloudflare, and `/private-gateway-doctor`. Tokens land in ignored `agent/mcp-auth.json` and `agent/auth.json`.
- Treat model IDs supplied through local `private-gateway` overlays as private information: never expose them in version-controlled content.
- pi-skill-toggle has a full UI layer (overlay, render, view-model)
