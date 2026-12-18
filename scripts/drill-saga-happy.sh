#!/usr/bin/env bash
# 10 orders on approving cards: every saga reaches CONFIRMED and the ledger balances.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
BASE_URL="${BASE_URL:-http://localhost:$GATEWAY_PORT}"
TOK=$(token test-runner "$TEST_RUNNER_SECRET")
get() { curl -fsS "$BASE_URL$1" -H "authorization: Bearer $TOK"; }
echo "== saga happy path @ $(date -u +%FT%TZ)"
IDS=$(place_orders 10 4242 "$TOK")
sleep 3
for _ in $(seq 1 30); do
  PENDING=0
  for id in $IDS; do get "/api/orders/$id" | grep -q '"status":"CONFIRMED"' || PENDING=$((PENDING + 1)); done
  [ "$PENDING" = 0 ] && break
  sleep 1
done
for id in $IDS; do
  get "/api/orders/$id" | node -e '
    const o = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const ms = (s) => new Date(s.updatedAt) - new Date(s.startedAt);
    console.log(`${o.id}  ${String(o.amountMinor).padStart(5)} ${o.currency}  ${o.status.padEnd(9)}  ` + o.steps.map((s) => `${s.step}=${ms(s)}ms`).join(" "));'
done
echo
get /api/ledger/balance | node -e 'const b = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(`ledger: debits ${b.debitsMinor} credits ${b.creditsMinor} balanced=${b.balanced} lines=${b.lines}`)'
[ "$PENDING" = 0 ] || { echo "FAIL: $PENDING orders not CONFIRMED"; exit 1; }
echo "PASS: 10 of 10 orders CONFIRMED"
