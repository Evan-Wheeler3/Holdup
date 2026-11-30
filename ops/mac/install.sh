#!/usr/bin/env bash
# Install Hold Up Studio as a background service on this Mac (starts at login, restarts on crash).
# Prerequisites: Homebrew, `brew install postgresql@16 ffmpeg node pnpm`, a filled-in .env in the repo root.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
PLIST="$HOME/Library/LaunchAgents/com.holdup.studio.plist"

[ -f "$REPO/.env" ] || { echo "Missing $REPO/.env — copy .env.example and fill it in first."; exit 1; }
brew services start postgresql@16 >/dev/null
createdb holdup 2>/dev/null || true
(cd "$REPO" && pnpm install && pnpm --filter @holdup/web build)

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
sed -e "s#__REPO__#$REPO#g" -e "s#__HOME__#$HOME#g" "$REPO/ops/mac/com.holdup.studio.plist" > "$PLIST"
launchctl unload "$PLIST" 2>/dev/null || true
launchctl load "$PLIST"
echo "Hold Up Studio installed. Dashboard: http://localhost:8787  Logs: ~/Library/Logs/holdup-studio.log"
echo "Tip: System Settings → Battery/Energy → 'Prevent automatic sleeping when the display is off' (on power adapter)"
echo "     keeps analytics snapshots on time. If the Mac sleeps, jobs run when it wakes and are marked 'delayed'."
