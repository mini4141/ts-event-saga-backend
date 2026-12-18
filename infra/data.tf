# ---------------------------------------------------------------- RDS PostgreSQL (private: only the EKS cluster security group may connect)
resource "random_password" "db" {
  length  = 24
  special = false
}

resource "aws_security_group" "db" {
  name_prefix = "${var.name}-db-"
  vpc_id      = aws_vpc.main.id
  description = "PostgreSQL, reachable from the EKS nodes only"
  ingress {
    description     = "postgres from EKS"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_eks_cluster.main.vpc_config[0].cluster_security_group_id]
  }
  lifecycle { create_before_destroy = true }
}

resource "aws_db_subnet_group" "main" {
  name       = var.name
  subnet_ids = aws_subnet.public[*].id
}

resource "aws_db_instance" "main" {
  identifier              = var.name
  engine                  = "postgres"
  engine_version          = "16"
  instance_class          = "db.t4g.micro"
  allocated_storage       = 20
  storage_type            = "gp3"
  db_name                 = "saga"
  username                = "saga"
  password                = random_password.db.result
  db_subnet_group_name    = aws_db_subnet_group.main.name
  vpc_security_group_ids  = [aws_security_group.db.id]
  publicly_accessible     = false
  multi_az                = false
  backup_retention_period = 0
  skip_final_snapshot     = true
  deletion_protection     = false
  apply_immediately       = true
}

# The services read this at start-up through IRSA and append their own ?schema=.
resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${var.name}/database-url"
  recovery_window_in_days = 0
}

resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id     = aws_secretsmanager_secret.database_url.id
  secret_string = "postgresql://saga:${random_password.db.result}@${aws_db_instance.main.address}:5432/saga"
}

# ---------------------------------------------------------------- SQS commands and replies, SNS fan-out
locals {
  queues = ["reserve-funds", "capture-funds", "release-hold", "payment-replies", "orders-payment-events", "analytics-payment-events"]
  fanout = ["orders-payment-events", "analytics-payment-events"]
}

resource "aws_sqs_queue" "q" {
  for_each                   = toset(local.queues)
  name                       = "${var.name}-${each.key}"
  visibility_timeout_seconds = 30
  message_retention_seconds  = 3600
}

resource "aws_sns_topic" "payment_events" {
  name = "${var.name}-payment-events"
}

resource "aws_sqs_queue_policy" "fanout" {
  for_each  = toset(local.fanout)
  queue_url = aws_sqs_queue.q[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.q[each.key].arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.payment_events.arn } }
    }]
  })
}

resource "aws_sns_topic_subscription" "fanout" {
  for_each             = toset(local.fanout)
  topic_arn            = aws_sns_topic.payment_events.arn
  protocol             = "sqs"
  endpoint             = aws_sqs_queue.q[each.key].arn
  raw_message_delivery = true
}
