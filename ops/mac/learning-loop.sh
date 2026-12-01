#!/usr/bin/env bash
# Daily learning loop: YouTube data (Hold Up Studio) → claude-animated-shorts/videos/LEARNING-LOG.md on main.
#   bash ops/mac/learning-loop.sh [--dry-run] [--force]
#     --dry-run  do everything except commit/push; the result is saved to ~/Library/Application Support/HoldUp/
#     --force    run Claude even if the data hasn't changed since the last run
# Safety (enforced here, not by the model):
#   - the data table between the GENERATED markers comes only from apps/server/src/learning/log-report.ts;
#   - the run is discarded unless the ONLY changed file is videos/LEARNING-LOG.md and the generated table is intact;
#   - production rules are never edited: proposals go in the log's "Proposed rule changes" section and to
#     Hold Up Studio (propose_rule_change), for the owner to approve.
# Scheduled by ~/Library/LaunchAgents/com.holdup.learning.plist (installed by ops/mac/install-learning.sh).
set -euo pipefail
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
HOLDUP=${HOLDUP_REPO:-$HOME/HoldUp/Holdup}
ANIM=${ANIM_REPO:-$HOME/claude-animated-shorts}
WT=${LEARNING_WORKTREE:-$HOME/HoldUp/learning-worktree}
STATE="$HOME/Library/Application Support/HoldUp"
LOGFILE=videos/LEARNING-LOG.md
BEGIN='<!-- BEGIN GENERATED DATA -->'
END='<!-- END GENERATED DATA -->'
TSX=$HOLDUP/packages/mcp/node_modules/.bin/tsx
MODEL=${LEARNING_MODEL:-opus}   # included in the Claude plan; override with LEARNING_MODEL=sonnet etc.
DRY=0; FORCE=0
for a in "$@"; do case $a in --dry-run) DRY=1;; --force) FORCE=1;; *) echo "unknown option $a"; exit 2;; esac; done
say() { printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
mkdir -p "$STATE"
TMP=$(mktemp -d); chmod 700 "$TMP"; trap 'rm -rf "$TMP"' EXIT

say "learning loop start (dry-run=$DRY force=$FORCE)"
set -a; source "$HOLDUP/secrets/holdup-mcp.env"; set +a
curl -fsS -m 5 "$HOLDUP_API_URL/api/health" >/dev/null || { say "platform not running at $HOLDUP_API_URL; skipping"; exit 0; }

# 1. Data table straight from the database.
(cd "$HOLDUP/apps/server" && set -a && source ../../.env && set +a && "$TSX" src/learning/log-report.ts) > "$TMP/report.md"
grep -q '^| Published (PT)' "$TMP/report.md" || { say "report generation failed"; cat "$TMP/report.md"; exit 1; }

# 2. Private, detached checkout of origin/main (never the owner's working copy).
git -C "$ANIM" fetch -q origin
[ -d "$WT" ] || git -C "$ANIM" worktree add -q --detach "$WT" origin/main
git -C "$WT" checkout -q --detach origin/main
git -C "$WT" reset -q --hard origin/main
git -C "$WT" clean -qfd
[ -f "$WT/$LOGFILE" ] && grep -qF "$BEGIN" "$WT/$LOGFILE" && grep -qF "$END" "$WT/$LOGFILE" \
  || { say "$LOGFILE missing or has no GENERATED markers on main; nothing done"; exit 1; }

# 3. Replace the generated section.
python3 -I - "$WT/$LOGFILE" "$TMP/report.md" "$BEGIN" "$END" <<'EOF'
import sys
path, rep, b, e = sys.argv[1:5]
s = open(path).read(); r = open(rep).read().rstrip("\n")
i, j = s.index(b) + len(b), s.index(e)
open(path, "w").write(s[:i] + "\n" + r + "\n" + s[j:])
EOF
if git -C "$WT" diff --quiet && [ $FORCE = 0 ]; then say "no new data since the last update; done"; exit 0; fi
cp "$WT/$LOGFILE" "$TMP/after-data.md"

# 4. Claude revises observations / hypotheses / guidance / proposals (only this file).
python3 -I - "$TMP/mcp.json" "$TSX" "$HOLDUP/packages/mcp/src/index.ts" <<'EOF'
import json, os, sys
out, tsx, idx = sys.argv[1:4]
json.dump({"mcpServers": {"holdup": {"command": tsx, "args": [idx],
  "env": {"HOLDUP_API_URL": os.environ["HOLDUP_API_URL"], "HOLDUP_API_TOKEN": os.environ["HOLDUP_API_TOKEN"]}}}}, open(out, "w"))
EOF
chmod 600 "$TMP/mcp.json"
# A dry run must not change anything, including the platform: no write tools.
WRITE_TOOLS=""; [ $DRY = 1 ] || WRITE_TOOLS="mcp__holdup__record_observation mcp__holdup__propose_rule_change"
say "running Claude"
(cd "$WT" && claude -p "$(cat "$HOLDUP/ops/mac/learning-prompt.md")" \
  --model "$MODEL" --mcp-config "$TMP/mcp.json" --strict-mcp-config --max-turns 60 \
  --allowedTools "Read" "Grep" "Glob" "Edit($LOGFILE)" \
    "mcp__holdup__get_analytics" "mcp__holdup__get_retention" "mcp__holdup__get_patterns" \
    "mcp__holdup__get_historical_findings" "mcp__holdup__get_production_rules" \
    $WRITE_TOOLS \
  > "$TMP/claude.txt" 2>&1) || { say "Claude run failed:"; tail -20 "$TMP/claude.txt"; exit 1; }
tail -5 "$TMP/claude.txt" | sed 's/^/  claude: /'

# 5. Guards.
CHANGED=$(git -C "$WT" status --porcelain | awk '{print $2}')
if [ "$CHANGED" != "$LOGFILE" ]; then say "REJECTED: files other than $LOGFILE changed: $CHANGED"; git -C "$WT" reset -q --hard; git -C "$WT" clean -qfd; exit 1; fi
python3 -I - "$WT/$LOGFILE" "$TMP/after-data.md" "$BEGIN" "$END" <<'EOF' || { say "REJECTED: the generated data table was altered"; git -C "$WT" reset -q --hard; exit 1; }
import sys
a, b, B, E = sys.argv[1:5]
sec = lambda p: (lambda s: s[s.index(B):s.index(E)])(open(p).read())
sys.exit(0 if sec(a) == sec(b) else 1)
EOF

THRU=$(grep -oE 'runs through \*\*[0-9-]+' "$TMP/report.md" | grep -oE '[0-9-]{10}' || echo unknown)
if [ $DRY = 1 ]; then
  cp "$WT/$LOGFILE" "$STATE/LEARNING-LOG.dry-run.md"; git -C "$WT" diff --stat
  say "dry run: result saved to $STATE/LEARNING-LOG.dry-run.md (not committed)"; exit 0
fi

# 6. Commit + push to main (retry once on a concurrent push).
git -C "$WT" add "$LOGFILE"
git -C "$WT" -c user.name="Hold Up Studio" -c user.email="$(git -C "$ANIM" config user.email)" \
  commit -q -m "Learning log: YouTube data through $THRU" -m "Automated daily update (Hold Up Studio learning loop). Data table generated from the database; findings revised by Claude. Rule changes are proposals only."
for attempt in 1 2; do
  if git -C "$WT" push -q origin HEAD:main; then say "pushed learning log (data through $THRU)"; exit 0; fi
  git -C "$WT" fetch -q origin && git -C "$WT" rebase -q origin/main || { git -C "$WT" rebase --abort; break; }
done
say "push failed; will retry tomorrow"; exit 1
