# Default glab and GitLab CLI commands to Cloudflare's internal GitLab instance
# so `glab api` works from /tmp or ~ without --hostname (retro R-20261124-7).
set -gx GITLAB_HOST gitlab.cfdata.org
