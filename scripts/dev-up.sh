#!/usr/bin/env bash
# Starts the whole stack locally with Docker Compose and loads demo data.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
render_realm "$LOCAL/realm.json"
docker build -q -t ts-event-saga-backend/node:dev --label com.docker.compose.project=ts-event-saga-backend . >/dev/null
docker compose up -d --wait --wait-timeout 420
BASE_URL="http://localhost:$GATEWAY_PORT"
wait_http "$BASE_URL/" 30
echo "admin page: $BASE_URL  (user demo, password in .env DEMO_PASSWORD)"
[ "${SKIP_SEED:-}" = 1 ] || bash scripts/seed.sh
