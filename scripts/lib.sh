#!/usr/bin/env bash
# Shared helpers. Source this, do not execute it.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL="$ROOT/.local"
mkdir -p "$LOCAL"
export PRISMA_HIDE_UPDATE_MESSAGE=1 MSYS_NO_PATHCONV=1

rand() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' | head -c "${1:-24}"; }

# .env from .env.example, with every empty secret filled with a random value (once).
ensure_env() {
  [ -f "$ROOT/.env" ] || cp "$ROOT/.env.example" "$ROOT/.env"
  local key
  for key in POSTGRES_PASSWORD CLICKHOUSE_PASSWORD KEYCLOAK_ADMIN_PASSWORD ORDERS_SVC_SECRET TEST_RUNNER_SECRET READONLY_SECRET DEMO_PASSWORD; do
    if grep -q "^$key=$" "$ROOT/.env"; then sed -i "s/^$key=$/$key=$(rand)/" "$ROOT/.env"; fi
  done
  set -a
  # shellcheck disable=SC1091
  . "$ROOT/.env"
  set +a
}

# Keycloak realm with the secrets filled in (gitignored; the template is in the chart).
render_realm() { # out-file
  sed -e "s/__ORDERS_SVC_SECRET__/$ORDERS_SVC_SECRET/" -e "s/__TEST_RUNNER_SECRET__/$TEST_RUNNER_SECRET/" \
    -e "s/__READONLY_SECRET__/$READONLY_SECRET/" -e "s/__DEMO_PASSWORD__/$DEMO_PASSWORD/" \
    "$ROOT/charts/saga/files/realm.template.json" >"$1"
}

# BASE_URL is the gateway (local) or the ingress load balancer (cloud).
token() { # client-id secret
  curl -fsS "$BASE_URL/auth/realms/saga/protocol/openid-connect/token" \
    -d grant_type=client_credentials -d "client_id=$1" -d "client_secret=$2" | sed -E 's/.*"access_token":"([^"]+)".*/\1/'
}

wait_http() { # url tries
  local i
  for ((i = 0; i < ${2:-60}; i++)); do
    curl -fsS -o /dev/null "$1" 2>/dev/null && return 0
    sleep 2
  done
  echo "timed out waiting for $1" >&2
  return 1
}

# Places N orders with the given card; prints the order ids.
place_orders() { # n card [token]
  local tok="${3:-$(token test-runner "$TEST_RUNNER_SECRET")}" i
  for ((i = 0; i < $1; i++)); do
    curl -fsS -X POST "$BASE_URL/api/orders" -H "authorization: Bearer $tok" -H 'content-type: application/json' \
      -d "{\"amountMinor\": $((1000 + RANDOM % 9000)), \"currency\": \"EUR\", \"cardLast4\": \"$2\"}" | sed -E 's/.*"id":"([^"]+)".*/\1/'
    echo
  done
}

# psql inside the local Postgres container (or a pod in the cloud via PSQL override).
psql_q() { # sql
  ${PSQL:-docker compose -f "$ROOT/docker-compose.yml" exec -T postgres psql -U saga -d saga} -At -c "$1"
}

redact() { sed -E -e 's/[0-9]{12}/<account>/g' -e 's/(eyJ[A-Za-z0-9_-]{10})[A-Za-z0-9._-]+/\1<redacted-jwt>/g' -e 's/([0-9]{1,3}\.){3}[0-9]{1,3}/<ip>/g'; }
