import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

/**
 * In AWS the database URL lives in Secrets Manager; the pod reads it at start-up with its IRSA role and puts it in
 * `DATABASE_URL` before Prisma connects. Locally `DATABASE_URL_SECRET_ID` is unset and `DATABASE_URL` is used as is.
 * The secret holds the base URL; each service appends its own `?schema=`.
 */
export async function loadDatabaseUrl(schema: string): Promise<void> {
  const secretId = process.env.DATABASE_URL_SECRET_ID;
  if (!secretId) return;
  const client = new SecretsManagerClient({ region: process.env.AWS_REGION ?? 'ap-southeast-2' });
  const res = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
  client.destroy();
  process.env.DATABASE_URL = `${res.SecretString}?schema=${schema}`;
}
