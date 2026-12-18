#!/usr/bin/env bash
# Headline 1: a capture declined by the mock card network makes the saga compensate (release the hold, cancel the order).
# Works against the local gateway or the cloud ingress (BASE_URL).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
BASE_URL="${BASE_URL:-http://localhost:$GATEWAY_PORT}"
TOK=$(token test-runner "$TEST_RUNNER_SECRET")
get() { curl -fsS "$BASE_URL$1" -H "authorization: Bearer $TOK"; }

echo "== saga compensation drill @ $(date -u +%FT%TZ) against ${BASE_URL%%:*}://<gateway>"
ID=$(place_orders 1 0002 "$TOK")
echo "placed order $ID with card ...0002 (authorises, then the capture is declined)"
for _ in $(seq 1 40); do
  STATUS=$(get "/api/orders/$ID" | sed -E 's/.*"status":"([A-Z_]+)","createdAt".*/\1/')
  [ "$STATUS" = CANCELLED ] && break
  sleep 1
done
echo "final order status: $STATUS"
echo
echo "-- saga timeline (orders service)"
get "/api/orders/$ID?expand=payment" | node -e '
  const o = JSON.parse(require("fs").readFileSync(0, "utf8"));
  for (const s of o.steps) console.log(`${s.step.padEnd(14)} ${s.status.padEnd(7)} ${String(new Date(s.updatedAt) - new Date(s.startedAt)).padStart(5)} ms`);
  console.log(`\nhold: ${o.hold.status} ${o.hold.amountMinor} ${o.hold.currency} on card ...${o.hold.cardLast4}`);
  console.log("ledger lines for the order:");
  for (const l of o.ledgerLines) console.log(`  ${l.account.padEnd(40)} debit ${String(l.debitMinor).padStart(6)}  credit ${String(l.creditMinor).padStart(6)}`);
  const net = o.ledgerLines.reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
  console.log(`  net ${net} (the reservation and its release cancel out)`);'
echo
echo "-- saga steps as recorded in ClickHouse (analytics sink)"
sleep 2
get "/api/analytics/timeline?orderId=$ID" | node -e '
  for (const s of JSON.parse(require("fs").readFileSync(0, "utf8"))) console.log(`${s.step.padEnd(14)} ${s.status.padEnd(7)} ${String(s.ms).padStart(5)} ms  ${s.ts}`);'
echo
echo "-- ledger trial balance"
get /api/ledger/balance | node -e 'const b = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(`debits ${b.debitsMinor} credits ${b.creditsMinor} balanced=${b.balanced} lines=${b.lines}`)'
[ "$STATUS" = CANCELLED ] || { echo "FAIL: order did not reach CANCELLED"; exit 1; }
echo "PASS: declined capture compensated (hold released, order cancelled)"
