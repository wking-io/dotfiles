# pnpm
# pnpm itself comes from the Vite+ shim (~/.local/share/vite-plus/bin/pnpm):
# projects get the version pinned in package.json `packageManager` (Stratus
# pins pnpm@12.11.2), everywhere else gets the default set by
# `vp env default pnpm@12` (see __configure_vite_plus in ~/.dotfiles/dot).
#
# Global packages (`pnpm add -g`) live in PNPM_HOME. pnpm 12 puts their
# executables in $PNPM_HOME/bin and refuses global installs until that is on
# PATH. Don't run `pnpm setup`: it appends to config.fish, which dotfiles owns.
if test -d "$HOME/Library/pnpm"
    set -gx PNPM_HOME "$HOME/Library/pnpm"
else
    set -gx PNPM_HOME "$HOME/.local/share/pnpm"
end
fish_add_path --global --path --append "$PNPM_HOME/bin"
