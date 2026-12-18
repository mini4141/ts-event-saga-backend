import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JWKS, JwtAuthGuard, remoteKeys } from '@saga/auth';
import { CardNetwork } from './card-network';
import { HealthController } from './health.controller';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { PrismaService } from './prisma.service';
import { redisProvider } from './redis';
import { MessagingRuntime } from './runtime';

@Module({
  controllers: [HealthController, PaymentsController],
  providers: [
    PrismaService,
    redisProvider,
    CardNetwork,
    PaymentsService,
    MessagingRuntime,
    { provide: JWKS, useFactory: remoteKeys },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
