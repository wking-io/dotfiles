# Work profile: OpenCode with Cloudflare's gateway and the cf-portal MCP.
# OpenCode merges OPENCODE_CONFIG over ~/.config/opencode/opencode.jsonc.
set -gx OPENCODE_CONFIG $HOME/.config/opencode/cloudflare.jsonc

# Cloudflare OpenCode: log in to the internal gateway + cf-portal MCP, then start
alias oc 'clear && opencode auth login https://opencode.cloudflare.dev && opencode mcp auth cf-portal && opencode'
# Disable automatic completion generation for oc to avoid errors
complete -c oc -e
# Jump to the stratus repo and start OpenCode
alias ocs 'cd $HOME/Developer/work/stratus && oc'
complete -c ocs -e
