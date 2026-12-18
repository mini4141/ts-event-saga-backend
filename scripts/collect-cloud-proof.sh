#!/usr/bin/env bash
# Phase 2 evidence from the CLI (no console login): deployed resources, a CloudWatch Logs sample, pods and queues.
set -uo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT"
export AWS_PROFILE=deployer AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2 MSYS_NO_PATHCONV=1
export KUBECONFIG="$(cygpath -m "$LOCAL/kubeconfig-eks" 2>/dev/null || echo "$LOCAL/kubeconfig-eks")"
TF="terraform -chdir=infra"
OUT="$ROOT/proof/phase2-cloud"
LB=$(sed 's#http://##' "$LOCAL/cloud-base-url" 2>/dev/null || echo none)
NAME=ts-event-saga-backend
scrub() { redact | sed "s#$LB#<ingress>#g"; }
{
  echo "# Deployed resources ($(date -u +%FT%TZ)), from Terraform state and describe calls"
  echo; echo "## terraform state list"; $TF state list
  echo; echo "## EKS"; aws eks describe-cluster --name $NAME --query 'cluster.{name:name,version:version,status:status,platform:platformVersion}' --output table
  aws eks describe-nodegroup --cluster-name $NAME --nodegroup-name main --query 'nodegroup.{instanceTypes:instanceTypes,desired:scalingConfig.desiredSize,status:status}' --output table
  echo; echo "## RDS"; aws rds describe-db-instances --db-instance-identifier $NAME --query 'DBInstances[0].{class:DBInstanceClass,engine:Engine,version:EngineVersion,multiAZ:MultiAZ,public:PubliclyAccessible,status:DBInstanceStatus}' --output table
  echo; echo "## SQS (messages counters after the drills)"
  for q in $(aws sqs list-queues --queue-name-prefix $NAME --query 'QueueUrls[]' --output text); do
    printf '%-60s %s\n' "${q##*/}" "$(aws sqs get-queue-attributes --queue-url "$q" --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible --query 'Attributes' --output text | tr '\t' ' ')"
  done
  echo; echo "## SNS"; aws sns list-subscriptions-by-topic --topic-arn "$($TF output -raw sns_topic_arn_base)${NAME}-payment-events" --query 'Subscriptions[].{protocol:Protocol,endpoint:Endpoint}' --output table
  echo; echo "## ECR"; aws ecr describe-images --repository-name $NAME/node --query 'imageDetails[].{tags:imageTags[0],sizeMB:imageSizeInBytes}' --output table
  echo; echo "## Secrets Manager"; aws secretsmanager describe-secret --secret-id $NAME/database-url --query '{name:Name,lastAccessed:LastAccessedDate}' --output table
  echo; echo "## IAM roles for service accounts"; kubectl get sa saga -o jsonpath='{.metadata.annotations}'; echo; kubectl -n amazon-cloudwatch get sa fluent-bit -o jsonpath='{.metadata.annotations}'; echo
  echo; echo "## Load balancer"; aws elb describe-load-balancers --query 'LoadBalancerDescriptions[].{dns:DNSName,instances:length(Instances)}' --output table
  echo; echo "## Kubernetes"; kubectl get nodes -o wide | awk '{print $1,$2,$5,$6}'; kubectl get pods -A -o wide | awk '{print $1,$2,$3,$4,$8}' | column -t
  kubectl get ingress saga
} 2>&1 | scrub >"$OUT/resources.txt"
{
  echo "# CloudWatch Logs sample: $($TF output -raw log_group) ($(date -u +%FT%TZ))"
  echo "## log streams"
  aws logs describe-log-streams --log-group-name "$($TF output -raw log_group)" --order-by LastEventTime --descending --max-items 12 --query 'logStreams[].logStreamName' --output text | tr '\t' '\n' | sed -E 's/_[0-9a-f]{64}\.log$//' 
  echo; echo "## saga events from the orders and payments pods (filter: saga.transition / payments.)"
  aws logs filter-log-events --log-group-name "$($TF output -raw log_group)" --filter-pattern '"saga.transition"' --max-items 12 --query 'events[].message' --output text | tr '\t' '\n' | cut -c1-400
  aws logs filter-log-events --log-group-name "$($TF output -raw log_group)" --filter-pattern '"payments.capture"' --max-items 6 --query 'events[].message' --output text | tr '\t' '\n' | cut -c1-400
} 2>&1 | scrub >"$OUT/logs/cloudwatch-sample.txt"
kubectl logs deploy/orders --tail=40 2>&1 | scrub >"$OUT/logs/orders-pod.txt"
echo "collected: resources.txt, logs/cloudwatch-sample.txt, logs/orders-pod.txt"
