{{- define "saga.labels" -}}
app.kubernetes.io/part-of: ts-event-saga-backend
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{- define "saga.image" -}}
{{ .Values.image.repository }}:{{ .Values.image.tag }}
{{- end -}}

{{/* Environment shared by orders, payments, ledger and analytics-sink. */}}
{{- define "saga.commonEnv" -}}
- { name: REDIS_URL, value: "redis://redis:6379" }
- { name: KAFKA_BROKERS, value: "kafka:9092" }
- { name: AWS_REGION, value: {{ .Values.aws.region | quote }} }
- { name: QUEUE_PREFIX, value: {{ .Values.aws.queuePrefix | quote }} }
- { name: SNS_TOPIC_ARN_BASE, value: {{ .Values.aws.snsTopicArnBase | quote }} }
- { name: KEYCLOAK_JWKS_URL, value: "http://keycloak:8080/auth/realms/saga/protocol/openid-connect/certs" }
- { name: KEYCLOAK_TOKEN_URL, value: "http://keycloak:8080/auth/realms/saga/protocol/openid-connect/token" }
- { name: MIGRATE_ON_START, value: "true" }
{{- if .Values.inCluster.localstack }}
- { name: AWS_ENDPOINT_URL, value: "http://localstack:4566" }
- { name: AWS_ACCESS_KEY_ID, value: "test" }
- { name: AWS_SECRET_ACCESS_KEY, value: "test" }
- { name: MESSAGING_BOOTSTRAP, value: "true" }
{{- end }}
{{- end -}}

{{- define "saga.dbEnv" -}}
{{- if .ctx.Values.databaseSecretId }}
- { name: DATABASE_URL_SECRET_ID, value: {{ .ctx.Values.databaseSecretId | quote }} }
{{- else }}
- name: DATABASE_URL
  value: "postgresql://saga:$(POSTGRES_PASSWORD)@postgres:5432/saga?schema={{ .schema }}"
{{- end }}
{{- end -}}
