#!/usr/bin/env bash
# Phase 3: tear everything down. Idempotent and safe to re-run: every step tolerates "already gone".
set -uo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
export AWS_PROFILE=deployer AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
export KUBECONFIG="$(cygpath -m "$LOCAL/kubeconfig-eks" 2>/dev/null || echo "$LOCAL/kubeconfig-eks")"
TF="terraform -chdir=infra"
NAME=ts-event-saga-backend

echo "== 1. helm uninstall (the ingress Service owns the ELB: it must go before the VPC)"
if aws eks describe-cluster --name $NAME >/dev/null 2>&1; then
  aws eks update-kubeconfig --name $NAME --kubeconfig "$KUBECONFIG" >/dev/null 2>&1
  helm uninstall saga --wait --timeout 5m 2>&1 || true
  helm uninstall fluent-bit -n amazon-cloudwatch --wait --timeout 3m 2>&1 || true
  kubectl -n ingress-nginx delete svc ingress-nginx-controller --wait=true --timeout=300s 2>&1 || true
  helm uninstall ingress-nginx -n ingress-nginx --wait --timeout 5m 2>&1 || true
fi
VPC=$($TF output -raw vpc_id 2>/dev/null || aws ec2 describe-vpcs --filters Name=tag:Project,Values=$NAME --query 'Vpcs[0].VpcId' --output text 2>/dev/null)
for _ in $(seq 1 30); do
  n=$(aws elb describe-load-balancers --query "length(LoadBalancerDescriptions[?VPCId=='$VPC'])" --output text 2>/dev/null || echo 0)
  [ "$n" = 0 ] && break
  echo "waiting for the ingress load balancer to go ($n left)"; sleep 10
done

echo "== 2. empty ECR (force_delete also covers it)"
ids=$(aws ecr list-images --repository-name $NAME/node --query 'imageIds[*]' --output json 2>/dev/null || echo '[]')
[ "$ids" != "[]" ] && aws ecr batch-delete-image --repository-name $NAME/node --image-ids "$ids" >/dev/null 2>&1 || true

echo "== 3. terraform destroy"
$TF init -input=false >/dev/null 2>&1
$TF destroy -input=false -auto-approve 2>&1 | tail -4
# second pass: ENIs and security groups can lag behind the first
$TF destroy -input=false -auto-approve 2>&1 | tail -2
echo "destroy finished; run scripts/verify-destroyed.sh"
