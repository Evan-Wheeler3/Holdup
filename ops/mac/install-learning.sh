#!/usr/bin/env bash
# Schedule the daily learning loop (07:30) on this Mac. Requires the platform installed (ops/mac/install.sh),
# secrets/holdup-mcp.env (created when Claude Code was connected) and the claude CLI signed in.
# Try it once first:  bash ops/mac/learning-loop.sh --dry-run --force
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/com.holdup.learning.plist"
[ -f "$REPO/secrets/holdup-mcp.env" ] || { echo "Missing $REPO/secrets/holdup-mcp.env (platform API token)."; exit 1; }
command -v claude >/dev/null || [ -x "$HOME/.local/bin/claude" ] || { echo "claude CLI not found."; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s#__REPO__#$REPO#g" -e "s#__HOME__#$HOME#g" "$REPO/ops/mac/com.holdup.learning.plist" > "$PLIST"
launchctl bootout "gui/$(id -u)/com.holdup.learning" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Learning loop scheduled daily at 07:30. Log: ~/Library/Logs/holdup-learning.log"
echo "Run now:  launchctl kickstart gui/$(id -u)/com.holdup.learning"
