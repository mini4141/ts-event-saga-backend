#!/usr/bin/env bash
# OAuth2/OIDC through the gateway: no token -> 401, a token without payments:write -> 403, with the role -> 200.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
BASE_URL="${BASE_URL:-http://localhost:$GATEWAY_PORT}"
claims() { cut -d. -f2 | tr '_-' '/+' | base64 -d 2>/dev/null | node -e '
  let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{ try { const c=JSON.parse(s); console.log(`azp=${c.azp} iss=${c.iss.replace(/^https?:\/\/[^/]+/,"<host>")} roles=${(c.realm_access?.roles||[]).filter(r=>r.includes(":")).join(",")}`) } catch { console.log("(undecodable)") } })'; }
code() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
WRITER=$(token test-runner "$TEST_RUNNER_SECRET")
READER=$(token readonly-client "$READONLY_SECRET")
ORDERS=$(token orders-svc "$ORDERS_SVC_SECRET")
echo "== authorization check @ $(date -u +%FT%TZ) (Keycloak client-credentials tokens, JWT validated in every service)"
echo "test-runner token:     $(echo "$WRITER" | claims)"
echo "readonly-client token: $(echo "$READER" | claims)"
echo "orders-svc token:      $(echo "$ORDERS" | claims)"
ID=$(place_orders 1 4242 "$WRITER")
sleep 4
echo
printf '%-70s %s\n' "GET  /api/orders/<id>                          no token" "$(code "$BASE_URL/api/orders/$ID")"
printf '%-70s %s\n' "GET  /api/orders/<id>                          garbage token" "$(code -H 'authorization: Bearer abc.def.ghi' "$BASE_URL/api/orders/$ID")"
printf '%-70s %s\n' "GET  /api/payments/holds/<id>                  orders-svc (payments:read)" "$(code -H "authorization: Bearer $ORDERS" "$BASE_URL/api/payments/holds/$ID")"
printf '%-70s %s\n' "POST /api/orders                               orders-svc (no orders:write)" "$(code -X POST -H "authorization: Bearer $ORDERS" -H 'content-type: application/json' -d '{"amountMinor":100,"currency":"EUR","cardLast4":"4242"}' "$BASE_URL/api/orders")"
printf '%-70s %s\n' "POST /api/payments/holds/<id>/release          readonly-client (no payments:write)" "$(code -X POST -H "authorization: Bearer $READER" "$BASE_URL/api/payments/holds/$ID/release")"
printf '%-70s %s\n' "POST /api/payments/holds/<id>/release          test-runner (payments:write)" "$(code -X POST -H "authorization: Bearer $WRITER" "$BASE_URL/api/payments/holds/$ID/release")"
printf '%-70s %s\n' "GET  /api/ledger/balance                       readonly-client (ledger:read)" "$(code -H "authorization: Bearer $READER" "$BASE_URL/api/ledger/balance")"
printf '%-70s %s\n' "GET  /api/internal (gateway forwards only known /api/* prefixes)" "$(code -H "authorization: Bearer $WRITER" "$BASE_URL/api/internal")"
echo
echo "403 body: $(curl -s -X POST -H "authorization: Bearer $READER" "$BASE_URL/api/payments/holds/$ID/release")"
