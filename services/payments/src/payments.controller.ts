import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '@saga/auth';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('holds/:orderId')
  @Roles('payments:read')
  hold(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.payments.hold(orderId);
  }

  /** Operator action: release a hold by hand. Needs the `payments:write` role. */
  @Post('holds/:orderId/release')
  @HttpCode(200)
  @Roles('payments:write')
  release(@Param('orderId', ParseUUIDPipe) orderId: string) {
    return this.payments.release(orderId);
  }
}
