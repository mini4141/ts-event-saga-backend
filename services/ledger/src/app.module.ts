import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JWKS, JwtAuthGuard, remoteKeys } from '@saga/auth';
import { HealthController } from './health.controller';
import { LedgerController } from './ledger.controller';
import { LedgerService } from './ledger.service';
import { PrismaService } from './prisma.service';
import { redisProvider } from './redis';
import { MessagingRuntime } from './runtime';

@Module({
  controllers: [HealthController, LedgerController],
  providers: [
    PrismaService,
    redisProvider,
    LedgerService,
    MessagingRuntime,
    { provide: JWKS, useFactory: remoteKeys },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
