import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '@saga/auth';
import type { Response } from 'express';
import { LedgerService } from './ledger.service';

@ApiTags('ledger')
@ApiBearerAuth()
@Controller('ledger')
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Get('balance')
  @Roles('ledger:read')
  async balance(@Res({ passthrough: true }) res: Response) {
    const { cache, body } = await this.ledger.balance();
    res.setHeader('x-cache', cache);
    return body;
  }

  @Get('orders/:orderId/lines')
  @Roles('ledger:read')
  lines(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.ledger.linesFor(orderId);
  }
}
