#!/usr/bin/env bash
# Every local test layer. Exits non-zero on the first failure. Reports go to REPORT_DIR (default .local/reports).
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
export JUNIT_DIR="${REPORT_DIR:-$LOCAL/reports}" PACT_DO_NOT_TRACK=true
mkdir -p "$JUNIT_DIR"
export PLAYWRIGHT_BROWSERS_PATH="$(cygpath -m "$LOCAL/ms-playwright" 2>/dev/null || echo "$LOCAL/ms-playwright")"
step() { echo; echo "===== $*"; }

step "build + lint";          pnpm build >/dev/null && pnpm lint
step "jest unit";             JEST_LAYER=unit pnpm exec jest --selectProjects unit
step "pact consumer";         JEST_LAYER=pact-consumer pnpm exec jest --selectProjects pact-consumer --runInBand
step "pact provider";         JEST_LAYER=pact-provider pnpm exec jest --selectProjects pact-provider --runInBand
step "testcontainers";        JEST_LAYER=integration pnpm exec jest --selectProjects integration --runInBand
step "compose stack";         SKIP_SEED=1 bash scripts/dev-up.sh
step "playwright";            (cd tests/e2e && pnpm exec playwright install chromium >/dev/null && BASE_URL="http://localhost:$GATEWAY_PORT" REPORT_DIR="$(cygpath -m "$JUNIT_DIR" 2>/dev/null || echo "$JUNIT_DIR")" pnpm exec playwright test)
step "drill: saga happy";     bash scripts/drill-saga-happy.sh
step "drill: compensation";   bash scripts/drill-compensation.sh
step "drill: kafka outage";   bash scripts/drill-kafka-outage.sh
echo; echo "ALL LAYERS GREEN"
