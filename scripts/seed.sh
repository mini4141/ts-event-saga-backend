#!/usr/bin/env bash
# Demo data: 10 approved orders so the admin page never starts empty. Users and roles come from the Keycloak realm.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
BASE_URL="${BASE_URL:-http://localhost:$GATEWAY_PORT}"
place_orders 10 4242 >/dev/null
echo "seeded 10 orders"
