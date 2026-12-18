#!/usr/bin/env bash
# Phase 2: deploy to AWS from this PC (profile `deployer`, ap-southeast-2), run the cloud tests and capture proof.
# terraform apply -> image to ECR -> kubeconfig -> NGINX ingress (one ELB) -> Fluent Bit (CloudWatch, IRSA)
# -> Helm (services read the RDS URL from Secrets Manager with IRSA, run Prisma migrations, use real SQS/SNS)
# -> seed + drills + Playwright against the ingress. Run scripts/destroy.sh right after.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
export AWS_PROFILE=deployer AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export KUBECONFIG="$(cygpath -m "$LOCAL/kubeconfig-eks" 2>/dev/null || echo "$LOCAL/kubeconfig-eks")"
TF="terraform -chdir=infra"
OUT="$ROOT/proof/phase2-cloud"
mkdir -p "$OUT/logs" "$OUT/tests" "$OUT/screenshots"

echo "== identity"
aws sts get-caller-identity --query Arn --output text | redact
grep -q '^Cloud window: started' PROGRESS.md || sed -i "s/^Cloud window: .*/Cloud window: started $(date -u +%FT%TZ) (first terraform apply)/" PROGRESS.md

echo "== 1. terraform apply"
$TF init -input=false >/dev/null
$TF apply -input=false -auto-approve | tail -3

REPO=$($TF output -raw ecr_repository)
REGISTRY=$($TF output -raw ecr_registry)
echo "== 2. image -> ECR"
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY" >/dev/null
docker image inspect ts-event-saga-backend/node:dev >/dev/null 2>&1 || docker build -q -t ts-event-saga-backend/node:dev .
docker tag ts-event-saga-backend/node:dev "$REPO:cloud"
docker push -q "$REPO:cloud" | redact

echo "== 3. kubeconfig, NGINX ingress controller (classic ELB)"
aws eks update-kubeconfig --name "$($TF output -raw cluster_name)" --kubeconfig "$KUBECONFIG" >/dev/null
kubectl wait --for=condition=Ready nodes --all --timeout=600s
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx >/dev/null 2>&1
helm repo add eks https://aws.github.io/eks-charts >/dev/null 2>&1
helm repo update ingress-nginx eks >/dev/null 2>&1
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx --version 4.15.1 -n ingress-nginx --create-namespace \
  --set controller.service.type=LoadBalancer --set controller.admissionWebhooks.enabled=false \
  --set controller.resources.requests.cpu=50m --set controller.resources.requests.memory=96Mi \
  --wait --timeout 10m | grep -E "STATUS"
LB=""
for _ in $(seq 1 60); do
  LB=$(kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].hostname}' 2>/dev/null || true)
  [ -n "$LB" ] && break
  sleep 10
done
[ -n "$LB" ] || { echo "load balancer hostname never appeared" >&2; exit 1; }
export BASE_URL="http://$LB"
echo "$BASE_URL" >"$LOCAL/cloud-base-url"

echo "== 4. Fluent Bit -> CloudWatch Logs (IRSA)"
# MSYS_NO_PATHCONV: Git Bash would turn the log group name (/aws/...) into a Windows path
MSYS_NO_PATHCONV=1 helm upgrade --install fluent-bit eks/aws-for-fluent-bit --version 0.2.1 -n amazon-cloudwatch --create-namespace \
  --set serviceAccount.name=fluent-bit --set serviceAccount.annotations."eks\.amazonaws\.com/role-arn"="$($TF output -raw fluent_bit_role_arn)" \
  --set cloudWatchLogs.enabled=true --set cloudWatchLogs.region=ap-southeast-2 --set cloudWatchLogs.autoCreateGroup=false \
  --set cloudWatchLogs.logGroupName="$($TF output -raw log_group)" --set cloudWatchLogs.logStreamPrefix=pod- \
  --set cloudWatch.enabled=false --set firehose.enabled=false --set kinesis.enabled=false --set elasticsearch.enabled=false \
  --wait --timeout 5m | grep -E "STATUS"

echo "== 5. helm: saga (RDS via Secrets Manager, real SQS/SNS, IRSA)"
kubectl create configmap admin-ui --from-file=apps/admin --dry-run=client -o yaml | kubectl apply -f - >/dev/null
helm upgrade --install saga charts/saga \
  --set image.repository="$REPO" --set image.tag=cloud --set image.pullPolicy=Always \
  --set inCluster.postgres=false --set inCluster.localstack=false \
  --set databaseSecretId="$($TF output -raw database_secret_id)" \
  --set aws.queuePrefix="$($TF output -raw queue_prefix)" --set aws.snsTopicArnBase="$($TF output -raw sns_topic_arn_base)" \
  --set serviceAccount.roleArn="$($TF output -raw app_role_arn)" \
  --set secrets.clickhousePassword="$CLICKHOUSE_PASSWORD" --set secrets.keycloakAdminPassword="$KEYCLOAK_ADMIN_PASSWORD" \
  --set secrets.ordersSvc="$ORDERS_SVC_SECRET" --set secrets.testRunner="$TEST_RUNNER_SECRET" \
  --set secrets.readonly="$READONLY_SECRET" --set secrets.demoPassword="$DEMO_PASSWORD" \
  --wait --timeout 15m | grep -E "STATUS|REVISION"
kubectl get pods -o wide | awk '{print $1, $2, $3, $4, $7}' | column -t

echo "== 6. wait for the ingress"
wait_http "$BASE_URL/auth/realms/saga/.well-known/openid-configuration" 90
wait_http "$BASE_URL/" 30

echo "== 7. seed, drills and tests against the cloud"
bash scripts/seed.sh
{ bash scripts/drill-saga-happy.sh; echo; bash scripts/drill-compensation.sh; } 2>&1 | sed "s#$LB#<ingress>#g" | redact | tee "$OUT/logs/cloud-saga.txt"
bash scripts/authz-check.sh 2>&1 | sed "s#$LB#<ingress>#g" | redact >"$OUT/logs/cloud-authz-check.txt"
bash scripts/capture-proof.sh phase2
bash scripts/collect-cloud-proof.sh
echo "deploy complete. Run scripts/destroy.sh now."
