#!/usr/bin/env bash
# Captures the proof for a phase: `phase1` (local, Compose) or `phase2` (cloud; BASE_URL = ingress URL, run by deploy.sh).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
PHASE="${1:?usage: capture-proof.sh phase1|phase2}"
export PLAYWRIGHT_BROWSERS_PATH="$(cygpath -m "$LOCAL/ms-playwright" 2>/dev/null || echo "$LOCAL/ms-playwright")"
win() { cygpath -m "$1" 2>/dev/null || echo "$1"; }

shots() { # dir set
  (cd tests/e2e && pnpm exec playwright install chromium >/dev/null &&
    SHOT_DIR="$(win "$1")" SHOT_SET="$2" CI_URL="${CI_URL:-}" pnpm exec playwright test -c capture.config.ts)
}

if [ "$PHASE" = phase1 ]; then
  OUT="$ROOT/proof/phase1-local"
  mkdir -p "$OUT/logs" "$OUT/tests" "$OUT/screenshots"
  export BASE_URL="http://localhost:$GATEWAY_PORT"

  echo "== every test layer (reports into proof/phase1-local/tests)"
  REPORT_DIR="$OUT/tests" bash scripts/test-all.sh 2>&1 | tee "$LOCAL/test-all.log" | redact >"$OUT/logs/test-all.txt"
  grep -q "ALL LAYERS GREEN" "$OUT/logs/test-all.txt"

  echo "== drill logs"
  bash scripts/drill-saga-happy.sh 2>&1 | redact >"$OUT/logs/saga-happy.txt"
  bash scripts/drill-compensation.sh 2>&1 | redact >"$OUT/logs/saga-compensation.txt"
  bash scripts/drill-kafka-outage.sh 2>&1 | grep -v ' Container ' | redact >"$OUT/logs/kafka-outage-drill.txt"
  bash scripts/authz-check.sh 2>&1 | redact >"$OUT/logs/authz-check.txt"

  echo "== pact verification log"
  PACT_DO_NOT_TRACK=true JEST_LAYER=pact-provider JUNIT_DIR="$LOCAL/reports" pnpm exec jest --selectProjects pact-provider --runInBand 2>&1 |
    grep -vE 'ts-jest|isolatedModules|DeprecationWarning|trace-deprecation|tracking events|PACT_DO_NOT_TRACK|^Please note|tracing subscriber|^\s*$' |
    sed 's/\x1b\[[0-9;]*m//g' >"$OUT/logs/pact-verify.txt"

  echo "== migrations and query plans"
  {
    for s in orders payments ledger; do
      echo "--- $s: prisma migrate status"
      docker compose exec -T "$s" node_modules/.bin/prisma migrate status 2>&1 | grep -vE '^\s*$|Update available|pris.ly|npm i|major update|guide at|Run the following|─|│' | sed -E 's/(postgresql:\/\/[^:]+:)[^@]+@/\1<redacted>@/'
      echo "--- $s: tables"
      psql_q "SELECT table_name FROM information_schema.tables WHERE table_schema = '$s' ORDER BY 1"
    done
  } >"$OUT/logs/migrate.txt" 2>&1
  {
    echo "-- orders: the admin page's list query and the relay's unsent-outbox query."
    echo "-- Planner settings: enable_seqscan=off so the plans show which index each query uses on this small demo table."
    echo
    for q in "SELECT id, status, created_at FROM orders.orders WHERE status = 'PENDING' ORDER BY created_at DESC LIMIT 50" \
             "SELECT id, destination FROM orders.outbox WHERE sent_at IS NULL ORDER BY created_at, id LIMIT 50 FOR UPDATE SKIP LOCKED" \
             "SELECT account, sum(debit_minor), sum(credit_minor) FROM ledger.ledger_lines WHERE order_id = (SELECT id FROM orders.orders LIMIT 1) GROUP BY account"; do
      echo "> $q"
      docker compose exec -T postgres psql -U saga -d saga -c "SET enable_seqscan = off;" -c "EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) $q" 2>&1 | grep -v '^SET$'
      echo
    done
    echo "-- table sizes"
    psql_q "SELECT schemaname || '.' || relname || ': ' || n_live_tup || ' rows' FROM pg_stat_user_tables ORDER BY 1"
  } >"$OUT/logs/explain-orders.txt"

  echo "== OpenAPI specs"
  mkdir -p docs/openapi
  for s in orders payments ledger; do
    (cd "services/$s" && OPENAPI_OUT="$(win "$ROOT/docs/openapi/$s.json")" node dist/main.js >/dev/null 2>&1)
  done

  echo "== DORA metrics"
  GITHUB_TOKEN=$(gh auth token) pnpm exec tsx tools/dora.ts >"$OUT/logs/dora.md"

  echo "== helm on kind (install, broken upgrade, rollback)"
  [ -s "$LOCAL/helm-rollback.raw" ] || bash scripts/kind-helm.sh >"$LOCAL/helm-rollback.raw" 2>&1
  grep -vE 'curl: \(|^ [•✓]|Thanks for using kind|You can now use|kubectl cluster-info|Set kubectl context|^$|^loaded ' "$LOCAL/helm-rollback.raw" | redact >"$OUT/logs/helm-rollback.txt"

  echo "== screenshots"
  CI_URL="${CI_URL:-$(gh run list --workflow ci --branch main --limit 1 --json url -q '.[0].url' 2>/dev/null || true)}" shots "$OUT/screenshots" local
else
  OUT="$ROOT/proof/phase2-cloud"
  mkdir -p "$OUT/logs" "$OUT/tests" "$OUT/screenshots"
  : "${BASE_URL:?BASE_URL (ingress URL) is required}"
  (cd tests/e2e && pnpm exec playwright install chromium >/dev/null && REPORT_DIR="$(win "$OUT/tests")" pnpm exec playwright test) 2>&1 |
    sed -E 's#https?://[a-z0-9.-]+elb\.amazonaws\.com#<ingress>#g' >"$OUT/logs/cloud-e2e.txt"
  shots "$OUT/screenshots" cloud
fi
echo "proof captured in $OUT"
