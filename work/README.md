# work

Cloudflare-only config, a second GNU Stow package next to `home/`. It mirrors
`~` the same way and is linked only on the work profile:

```bash
dot work enable   # or answer yes to "Set up Cloudflare work config?" in dot init
```

A path must not exist in both `home/` and `work/`. Config that both profiles
need is split into a core file in `home/` and an overlay here that the core
file includes (see the root AGENTS.md, "WORK PROFILE").

Stow skips this README (it ignores top-level `README.*`).
