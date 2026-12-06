#!/usr/bin/env bash
# Sincronização mensal CNES → Postgres (agendar via crontab).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

mkdir -p "$ROOT/logs"
LOCK="$ROOT/logs/cnes-sync.lock"
LOG="$ROOT/logs/cnes-sync.log"

exec 9>"$LOCK"
if ! flock -n 9; then
  echo "$(date -Iseconds) sync já em execução, ignorando." >>"$LOG"
  exit 0
fi

{
  echo "=== $(date -Iseconds) início ==="
  if [[ -f "$ROOT/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "$ROOT/.env"
    set +a
  fi
  if [[ -z "${PG_DATABASE_URL:-}" && -z "${DATABASE_URL:-}" ]]; then
    echo "ERRO: PG_DATABASE_URL não definida"
    exit 1
  fi
  /usr/bin/node "$ROOT/scripts/sync-cnes-pharmacies.mjs"
  echo "=== $(date -Iseconds) fim ==="
} >>"$LOG" 2>&1