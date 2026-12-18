import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { bootstrapLocalMessaging, ensureKafkaTopics, loadDatabaseUrl, messagingConfig } from '@saga/messaging';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  await loadDatabaseUrl('payments');
  // migrations run after the URL is known (in AWS it comes from Secrets Manager), before Prisma connects
  if (process.env.MIGRATE_ON_START === 'true') execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], { stdio: 'inherit' });
  if (process.env.MESSAGING_BOOTSTRAP === 'true') await bootstrapLocalMessaging(messagingConfig('payments'));
  else if (!process.env.OPENAPI_OUT) await ensureKafkaTopics(messagingConfig('payments'));
  const app = await NestFactory.create(AppModule, { logger: new ConsoleLogger({ json: true }) });
  app.setGlobalPrefix('api', { exclude: ['healthz'] });
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('payments service').setVersion('0.1.0').addBearerAuth().build(),
  );
  if (process.env.OPENAPI_OUT) {
    writeFileSync(process.env.OPENAPI_OUT, JSON.stringify(doc, null, 2) + '\n');
    // exit explicitly: the Redis client created with the module would keep the process alive
    process.exit(0);
  }
  SwaggerModule.setup('api/payments/docs', app, doc);
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000));
}

void bootstrap();
