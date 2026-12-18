import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, StartedTestContainer, Wait } from 'testcontainers';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';

const root = join(__dirname, '..', '..');

/** PostgreSQL 16 with the service's Prisma migrations applied; returns the service's DATABASE_URL. */
export async function postgresWithSchema(service: string): Promise<{ pg: StartedPostgreSqlContainer; url: string }> {
  const pg = await new PostgreSqlContainer('postgres:16.10-alpine').start();
  const url = `${pg.getConnectionUri()}?schema=${service}`;
  const prisma = join(root, 'services', service, 'node_modules', '.bin', process.platform === 'win32' ? 'prisma.CMD' : 'prisma');
  execFileSync(prisma, ['migrate', 'deploy'], {
    cwd: join(root, 'services', service),
    env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  return { pg, url };
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const srv = createServer().listen(0, () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });

/**
 * LocalStack (SQS, SNS) with the AWS SDK pointed at it through the standard environment variables. The SDK sends
 * SQS calls to the queue URL LocalStack returns, so LocalStack must advertise the host port: it is bound explicitly.
 */
export async function localstack(): Promise<StartedTestContainer> {
  const port = await freePort();
  const ls = await new GenericContainer('localstack/localstack:4.9.2')
    .withExposedPorts({ container: 4566, host: port })
    .withEnvironment({ SERVICES: 'sqs,sns', SQS_ENDPOINT_STRATEGY: 'path', LOCALSTACK_HOST: `localhost:${port}` })
    .withWaitStrategy(Wait.forLogMessage('Ready.'))
    .withStartupTimeout(120_000)
    .start();
  Object.assign(process.env, {
    AWS_ENDPOINT_URL: `http://localhost:${port}`,
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    AWS_REGION: 'ap-southeast-2',
  });
  return ls;
}

/**
 * Official apache/kafka 3.9.1 in KRaft mode (the Testcontainers Kafka module targets the Confluent images).
 * The advertised listener needs the host port up front, so a free port is picked and bound explicitly.
 */
export async function kafka(): Promise<StartedTestContainer> {
  const port = await freePort();
  const k = await new GenericContainer('apache/kafka:3.9.1')
    .withExposedPorts({ container: 9094, host: port })
    .withEnvironment({
      KAFKA_NODE_ID: '1',
      KAFKA_PROCESS_ROLES: 'broker,controller',
      KAFKA_LISTENERS: 'INTERNAL://:9092,EXTERNAL://:9094,CONTROLLER://:9093',
      KAFKA_ADVERTISED_LISTENERS: `INTERNAL://localhost:9092,EXTERNAL://localhost:${port}`,
      KAFKA_LISTENER_SECURITY_PROTOCOL_MAP: 'INTERNAL:PLAINTEXT,EXTERNAL:PLAINTEXT,CONTROLLER:PLAINTEXT',
      KAFKA_INTER_BROKER_LISTENER_NAME: 'INTERNAL',
      KAFKA_CONTROLLER_LISTENER_NAMES: 'CONTROLLER',
      KAFKA_CONTROLLER_QUORUM_VOTERS: '1@localhost:9093',
      KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_REPLICATION_FACTOR: '1',
      KAFKA_TRANSACTION_STATE_LOG_MIN_ISR: '1',
      KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS: '0',
    })
    .withWaitStrategy(Wait.forLogMessage(/Kafka Server started/))
    .withStartupTimeout(120_000)
    .start();
  process.env.KAFKA_BROKERS = `localhost:${port}`;
  return k;
}

export const eventually = async (check: () => Promise<boolean>, timeoutMs = 30000) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('condition not met in time');
};
