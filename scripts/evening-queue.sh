#!/usr/bin/env bash
# Evening matchmaking window: queue and play automatically, rotating difficulty.
export PATH=/usr/local/bin:/usr/bin:/bin:$PATH
# Cron entry (Asia/Shanghai):
#   0 20 * * * cd /home/admin/friberg-bot && ./scripts/evening-queue.sh >> logs/cron.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "${1:-}" != "--now" ]]; then
  hour=$(date +%H)
  if (( hour < 20 || hour >= 23 )); then
    echo "[$(date '+%F %T')] outside 20:00-23:00 window, skip"
    exit 0
  fi
fi

exec 9>/tmp/zero-guess-evening.lock
if ! flock -n 9; then
  echo "[$(date '+%F %T')] another evening run holds the lock, skip"
  exit 0
fi

mkdir -p logs
LOG="logs/evening-$(date +%F).log"
DURATION="${DURATION:-3300}"
MODES="${MODES:-normal easy beginner}"
USER_NAME="${FRIBERG_USER:-}"
PASSWORD="${FRIBERG_PASS:-}"
if [[ -z "$USER_NAME" && -f data/account.env ]]; then
  set -a
  # shellcheck disable=SC1091
  source data/account.env
  set +a
  USER_NAME="${FRIBERG_USER:-}"
  PASSWORD="${FRIBERG_PASS:-}"
fi
if [[ -z "$USER_NAME" ]]; then
  echo "[$(date '+%F %T')] missing credentials (data/account.env), abort" | tee -a "$LOG"
  exit 1
fi

for mode in $MODES; do
  echo "[$(date '+%F %T')] queue mode=$mode duration=${DURATION}s" | tee -a "$LOG"
  node src/bot-online.mjs "$USER_NAME" "$PASSWORD" "$mode" "$DURATION" >> "$LOG" 2>&1 || {
    echo "[$(date '+%F %T')] mode=$mode exited with $?" | tee -a "$LOG"
  }
done
echo "[$(date '+%F %T')] evening run finished" | tee -a "$LOG"
