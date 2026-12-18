#!/usr/bin/env bash
# Headline 2: stop the Kafka broker, place 20 orders, start it again. Every Kafka-bound outbox row is published exactly
# once (topic offsets grow by exactly the number of rows), consumers apply each event once, and the ledger balances.
# Local only: drives the Compose stack.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
BASE_URL="http://localhost:$GATEWAY_PORT"
DC="env MSYS_NO_PATHCONV=1 docker compose"
offsets() { # topic -> sum of end offsets
  $DC exec -T kafka /opt/kafka/bin/kafka-get-offsets.sh --bootstrap-server localhost:9092 --topic "$1" 2>/dev/null | awk -F: '{s+=$3} END {print s+0}'
}
kafka_rows() { # schema topic -> outbox rows bound for the topic
  psql_q "SELECT count(*) FROM $1.outbox WHERE destination = 'kafka:$2'"
}
unsent() { psql_q "SELECT (SELECT count(*) FROM orders.outbox WHERE sent_at IS NULL) + (SELECT count(*) FROM payments.outbox WHERE sent_at IS NULL) + (SELECT count(*) FROM ledger.outbox WHERE sent_at IS NULL)"; }
redis_n() { $DC exec -T redis redis-cli GET "$1" | tr -d '\r' | sed 's/^$/0/'; }

echo "== Kafka outage drill @ $(date -u +%FT%TZ)"
TOK=$(token test-runner "$TEST_RUNNER_SECRET")
for t in orders.events payments.events ledger.events; do eval "OFF0_${t%%.*}=$(offsets $t)"; done
R0_o=$(kafka_rows orders orders.events); R0_p=$(kafka_rows payments payments.events); R0_l=$(kafka_rows ledger ledger.events)
L0=$(psql_q "SELECT count(*) FROM ledger.ledger_lines")
D0=$(redis_n dedupe-skipped:ledger)
echo "before: offsets orders=$OFF0_orders payments=$OFF0_payments ledger=$OFF0_ledger; ledger lines=$L0"

echo
echo "-- 1. stop the Kafka broker"
$DC stop kafka >/dev/null
echo "kafka: $($DC ps -a kafka --format '{{.Status}}')"

echo "-- 2. place 20 orders while Kafka is down"
place_orders 20 4242 "$TOK" >/dev/null
sleep 12
echo "orders by status: $(psql_q "SELECT string_agg(status || '=' || n, ' ') FROM (SELECT status, count(*) n FROM orders.orders WHERE created_at > now() - interval '1 minute' GROUP BY status) s")"
echo "outbox rows waiting for Kafka (all services): $(unsent)"
echo "relay backoff log lines (orders): $($DC logs --since 60s orders 2>/dev/null | grep -c 'outbox.publish_failed' || true)"
echo "sample: $($DC logs --since 60s orders 2>/dev/null | grep 'outbox.publish_failed' | tail -1 | sed -E 's/^[^{]*//' | cut -c1-220)"

echo
echo "-- 3. start Kafka again"
$DC start kafka >/dev/null
for _ in $(seq 1 40); do $DC ps kafka --format '{{.Status}}' | grep -q healthy && break; sleep 3; done
echo "kafka: $($DC ps kafka --format '{{.Status}}')"
for _ in $(seq 1 60); do [ "$(unsent)" = 0 ] && break; sleep 2; done
sleep 8   # let the ledger and analytics consumers catch up
echo "outbox rows waiting after recovery: $(unsent)"
echo "relay recovered log lines (orders): $($DC logs --since 120s orders 2>/dev/null | grep -c 'outbox.recovered' || true)"

echo
echo "-- 4. exactly once"
FAIL=0
for pair in orders:orders.events payments:payments.events ledger:ledger.events; do
  svc=${pair%%:*}; topic=${pair#*:}
  before_off=$(eval echo "\$OFF0_$svc"); after_off=$(offsets "$topic")
  case $svc in orders) before_rows=$R0_o ;; payments) before_rows=$R0_p ;; ledger) before_rows=$R0_l ;; esac
  after_rows=$(kafka_rows "$svc" "$topic")
  d_off=$((after_off - before_off)); d_rows=$((after_rows - before_rows))
  verdict=OK; [ "$d_off" = "$d_rows" ] || { verdict=MISMATCH; FAIL=1; }
  echo "$topic: outbox rows written $d_rows, messages added to the topic $d_off -> $verdict"
done
DUP=$(psql_q "SELECT count(*) FROM (SELECT event_id FROM ledger.ledger_lines GROUP BY event_id HAVING count(*) <> 2) d")
L1=$(psql_q "SELECT count(*) FROM ledger.ledger_lines")
EXP=$(psql_q "SELECT 2 * count(*) FROM payments.outbox o WHERE o.destination = 'kafka:payments.events' AND o.type IN ('FundsReserved','HoldReleased')")
EXP=$((EXP + $(psql_q "SELECT 2 * count(*) FROM orders.outbox WHERE destination = 'kafka:orders.events' AND type = 'OrderConfirmed'")))
echo "ledger lines: $L1 (expected 2 per posting event: $EXP); events posted other than exactly twice: $DUP"
echo "duplicate deliveries skipped by the ledger's Redis dedupe during the drill: $(( $(redis_n dedupe-skipped:ledger) - D0 ))"
BAL=$(curl -fsS "$BASE_URL/api/ledger/balance" -H "authorization: Bearer $TOK")
echo "trial balance: $(echo "$BAL" | node -e 'const b=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(`debits ${b.debitsMinor} credits ${b.creditsMinor} balanced=${b.balanced}`)')"
[ "$L1" = "$EXP" ] && [ "$DUP" = 0 ] && echo "$BAL" | grep -q '"balanced":true' || FAIL=1
CONF=$(psql_q "SELECT count(*) FROM orders.orders WHERE status NOT IN ('CONFIRMED','CANCELLED')")
echo "orders not finished: $CONF"
[ "$CONF" = 0 ] || FAIL=1
[ "$FAIL" = 0 ] && echo "PASS: no event lost, none duplicated, ledger balanced" || { echo "FAIL"; exit 1; }
