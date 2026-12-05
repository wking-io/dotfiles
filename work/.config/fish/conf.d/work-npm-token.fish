# Work profile. Loads after vite-plus.fish (conf.d runs in name order), which
# puts the Vite+ bin first on PATH.
# npm-token-shims/pnpm wraps the Vite+ pnpm shim to export NPM_TOKEN from the
# cached cloudflared token, so agent bash calls and git hooks can reach the
# private registry. It must come before the Vite+ bin.
set -l __npm_token_shims "$HOME/.local/share/npm-token-shims"
if test -d $__npm_token_shims
    while set -l __vp_idx (contains -i -- $__npm_token_shims $PATH)
        set -e PATH[$__vp_idx]
    end
    set -gx PATH $__npm_token_shims $PATH
end
