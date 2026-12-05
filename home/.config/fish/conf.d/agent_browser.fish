# Agent browsers (dash-browser-verify's launch-chrome.sh, puppeteer, karma) run
# Playwright's Chrome for Testing, not /Applications/Google Chrome.app. A debug
# Google Chrome shares the bundle id com.google.Chrome with yours, and macOS
# then sends links clicked in Rex to whichever instance started first
# (retro R-20261118-3). Chrome for Testing is com.google.chrome.for.testing.
# Install or update it with `npx playwright install chromium`.
set -l agent_chrome_bins $HOME/Library/Caches/ms-playwright/chromium-*/chrome-mac-arm64/"Google Chrome for Testing.app"/Contents/MacOS/"Google Chrome for Testing"
if set -q agent_chrome_bins[1]
    # Wrapper `cd`s to $HOME before execing the newest Playwright Chrome for
    # Testing so `:9222` never inherits a caller's worktree as cwd (R-20261125-2).
    set -gx CHROME_BIN "$HOME/.local/bin/agent-chrome"
end
