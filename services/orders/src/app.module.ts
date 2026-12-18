import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JWKS, JwtAuthGuard, TokenClient, remoteKeys } from '@saga/auth';
import { DownstreamClients } from './clients';
import { HealthController } from './health.controller';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PrismaService } from './prisma.service';
import { redisProvider } from './redis';
import { MessagingRuntime } from './runtime';

@Module({
  controllers: [HealthController, OrdersController],
  providers: [
    PrismaService,
    redisProvider,
    OrdersService,
    MessagingRuntime,
    { provide: TokenClient, useFactory: () => new TokenClient() },
    { provide: DownstreamClients, useFactory: (t: TokenClient) => new DownstreamClients(t), inject: [TokenClient] },
    { provide: JWKS, useFactory: remoteKeys },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
