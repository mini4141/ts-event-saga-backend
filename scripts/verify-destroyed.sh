#!/usr/bin/env bash
# Phase 3 check: exits non-zero if anything billable from this project is left. Direct describe calls are authoritative;
# the tagging API is listed too (its index can lag a few minutes behind deletions).
set -uo pipefail
export MSYS_NO_PATHCONV=1 AWS_PROFILE=deployer AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2
NAME=ts-event-saga-backend
FAIL=0
check() { # label value (empty, 0 or None = clean)
  if [ -z "$2" ] || [ "$2" = "0" ] || [ "$2" = "None" ]; then echo "OK    $1"; else echo "FAIL  $1: $2"; FAIL=1; fi
}
echo "verify-destroyed @ $(date -u +%FT%TZ) (account redacted, region $AWS_REGION)"
check "EKS cluster $NAME" "$(aws eks list-clusters --query "length(clusters[?@=='$NAME'])" --output text)"
check "RDS instance $NAME" "$(aws rds describe-db-instances --query "length(DBInstances[?DBInstanceIdentifier=='$NAME'])" --output text)"
check "SQS queues $NAME-*" "$(aws sqs list-queues --queue-name-prefix $NAME --query 'length(QueueUrls || `[]`)' --output text)"
check "SNS topics $NAME-*" "$(aws sns list-topics --query "length(Topics[?contains(TopicArn, '$NAME')])" --output text)"
check "ECR repositories $NAME/*" "$(aws ecr describe-repositories --query "length(repositories[?starts_with(repositoryName, '$NAME')])" --output text 2>/dev/null)"
VPCS=$(aws ec2 describe-vpcs --filters Name=tag:Project,Values=$NAME --query 'Vpcs[].VpcId' --output text)
check "VPC tagged Project=$NAME" "$VPCS"
check "Classic load balancers tagged for the cluster" "$(aws elb describe-load-balancers --query 'LoadBalancerDescriptions[].LoadBalancerName' --output text | tr '\t' '\n' | while read -r n; do [ -n "$n" ] && aws elb describe-tags --load-balancer-names "$n" --query "TagDescriptions[?Tags[?Key=='kubernetes.io/cluster/$NAME']].LoadBalancerName" --output text; done)"
check "ELBv2 load balancers tagged for the cluster" "$(aws elbv2 describe-load-balancers --query 'LoadBalancers[].LoadBalancerArn' --output text | tr '\t' '\n' | while read -r a; do [ -n "$a" ] && aws elbv2 describe-tags --resource-arns "$a" --query "TagDescriptions[?Tags[?Key=='kubernetes.io/cluster/$NAME']].ResourceArn" --output text; done)"
check "EBS volumes tagged for the cluster" "$(aws ec2 describe-volumes --filters Name=tag-key,Values=kubernetes.io/cluster/$NAME --query 'length(Volumes)' --output text)"
check "EC2 instances of the node group" "$(aws ec2 describe-instances --filters Name=tag:eks:cluster-name,Values=$NAME Name=instance-state-name,Values=pending,running,stopping,stopped --query 'length(Reservations[].Instances[])' --output text)"
check "NAT gateways in the project VPC" "$(aws ec2 describe-nat-gateways --filter Name=tag:Project,Values=$NAME Name=state,Values=pending,available --query 'length(NatGateways)' --output text)"
check "Secrets $NAME/*" "$(aws secretsmanager list-secrets --filters Key=name,Values=$NAME --query 'length(SecretList)' --output text)"
check "CloudWatch log groups /aws/eks/$NAME" "$(aws logs describe-log-groups --log-group-name-prefix /aws/eks/$NAME --query 'length(logGroups)' --output text)"
echo "--- tagging API (Project=$NAME)"
TAGGED=$(aws resourcegroupstaggingapi get-resources --tag-filters Key=Project,Values=$NAME --query 'ResourceTagMappingList[].ResourceARN' --output text | tr '\t' '\n' | sed '/^$/d' | sed -E 's/[0-9]{12}/<account>/')
if [ -n "$TAGGED" ]; then echo "$TAGGED"; echo "NOTE  the tagging index lags deletions; the direct checks above are authoritative"; else echo "OK    tagging API lists nothing"; fi
[ "$FAIL" = 0 ] && echo "RESULT: nothing billable remains" || echo "RESULT: BILLABLE RESOURCES REMAIN"
exit "$FAIL"
