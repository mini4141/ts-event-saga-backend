#!/usr/bin/env bash
# Runs the Helm chart once on kind (NGINX ingress, every pod in-cluster), checks a saga through the ingress,
# then shows a failed upgrade and `helm rollback`. Prints a log for proof/phase1-local/logs/helm-rollback.txt.
# Deletes the kind cluster at the end unless KEEP_KIND=1.
set -uo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
ensure_env
CLUSTER=ts-event-saga-backend
export KUBECONFIG="$LOCAL/kubeconfig-kind"
KCFG=$(cygpath -m "$KUBECONFIG" 2>/dev/null || echo "$KUBECONFIG")
export KUBECONFIG="$KCFG"
INGRESS_PORT=18580
BASE_URL="http://localhost:$INGRESS_PORT"

cat >"$LOCAL/kind.yaml" <<YAML
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
    labels: { ingress-ready: "true" }
    extraPortMappings:
      - { containerPort: 80, hostPort: $INGRESS_PORT, listenAddress: "127.0.0.1" }
YAML
echo "== kind cluster"
kind get clusters 2>/dev/null | grep -qx "$CLUSTER" || kind create cluster --name "$CLUSTER" --config "$(cygpath -m "$LOCAL/kind.yaml")" --kubeconfig "$KCFG" --wait 120s
docker image inspect ts-event-saga-backend/node:dev >/dev/null 2>&1 || docker build -q -t ts-event-saga-backend/node:dev .
# load every image from the host's Docker instead of pulling inside kind (Docker Hub pulls from the node time out
# here, and `kind load` trips over the multi-platform image store, so: docker save | ctr import)
CTRL_IMG=registry.k8s.io/ingress-nginx/controller:v1.15.1
for img in ts-event-saga-backend/node:dev postgres:16.10-alpine redis:7.4-alpine apache/kafka:3.9.1 \
  clickhouse/clickhouse-server:25.8 quay.io/keycloak/keycloak:26.4 localstack/localstack:4.9.2 nginx:1.28-alpine "$CTRL_IMG"; do
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
  docker exec "$CLUSTER-control-plane" crictl inspecti "$img" >/dev/null 2>&1 && continue
  docker save --platform linux/amd64 "$img" | docker exec -i "$CLUSTER-control-plane" ctr -n k8s.io images import --digests - >/dev/null
  echo "loaded $img"
done

echo "== NGINX ingress controller (ingress-nginx chart 4.15.1)"
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx >/dev/null 2>&1
helm repo update ingress-nginx >/dev/null 2>&1
helm upgrade --install ingress-nginx ingress-nginx/ingress-nginx --version 4.15.1 -n ingress-nginx --create-namespace \
  --set controller.hostPort.enabled=true --set controller.service.type=ClusterIP \
  --set-string controller.nodeSelector.ingress-ready=true --set controller.image.digest= --set controller.image.pullPolicy=IfNotPresent --set controller.admissionWebhooks.enabled=false \
  --wait --timeout 5m | grep -E "STATUS|REVISION"

kubectl create configmap admin-ui --from-file=apps/admin --dry-run=client -o yaml | kubectl apply -f - >/dev/null
SET=(--set secrets.postgresPassword="$POSTGRES_PASSWORD" --set secrets.clickhousePassword="$CLICKHOUSE_PASSWORD"
  --set secrets.keycloakAdminPassword="$KEYCLOAK_ADMIN_PASSWORD" --set secrets.ordersSvc="$ORDERS_SVC_SECRET"
  --set secrets.testRunner="$TEST_RUNNER_SECRET" --set secrets.readonly="$READONLY_SECRET" --set secrets.demoPassword="$DEMO_PASSWORD")

echo
echo "== helm install saga (revision 1, image tag dev)"
helm uninstall saga --wait >/dev/null 2>&1 || true
helm upgrade --install saga charts/saga "${SET[@]}" --wait --timeout 15m | grep -E "STATUS|REVISION"
kubectl get pods -o wide | awk '{print $1, $2, $3, $5}' | column -t
echo
echo "== smoke test through the ingress"
wait_http "$BASE_URL/auth/realms/saga/.well-known/openid-configuration" 150 && echo "keycloak via ingress: up"
ID=$(place_orders 1 4242 | head -1)
TOK=$(token test-runner "$TEST_RUNNER_SECRET")
for _ in $(seq 1 30); do
  S=$(curl -fsS "$BASE_URL/api/orders/$ID" -H "authorization: Bearer $TOK" | sed -E 's/.*"status":"([A-Z_]+)","createdAt".*/\1/')
  [ "$S" = CONFIRMED ] && break
  sleep 2
done
echo "order $ID via ingress -> $S"

echo
echo "== helm upgrade to a broken image tag (revision 2): pods never become ready, --wait times out"
helm upgrade saga charts/saga "${SET[@]}" --set image.tag=does-not-exist --wait --timeout 90s 2>&1 | tail -2
kubectl get pods -l app=orders | awk '{print $1, $2, $3}' | column -t
helm history saga | awk -F'\t' '{print $1, $3, $4}' | column -t
echo
echo "== helm rollback to revision 1"
helm rollback saga 1 --wait --timeout 5m
kubectl rollout status deploy/orders --timeout=180s
helm history saga | awk -F'\t' '{print $1, $3, $4, $6}' | column -t
S2=$(curl -fsS "$BASE_URL/api/orders/$ID" -H "authorization: Bearer $(token test-runner "$TEST_RUNNER_SECRET")" | sed -E 's/.*"status":"([A-Z_]+)","createdAt".*/\1/')
echo "after rollback, order $ID -> $S2"
echo "kubectl get deploy orders image: $(kubectl get deploy orders -o jsonpath='{.spec.template.spec.containers[0].image}')"

if [ "${KEEP_KIND:-}" != 1 ]; then
  echo
  echo "== delete the kind cluster"
  kind delete cluster --name "$CLUSTER" --kubeconfig "$KCFG"
fi
