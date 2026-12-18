import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Principal, Roles } from '@saga/auth';
import { DownstreamClients } from './clients';
import { OrdersService } from './orders.service';

class PlaceOrderDto {
  @ApiProperty({ example: 12500, description: 'amount in minor units (cents)' })
  amountMinor!: number;
  @ApiProperty({ example: 'EUR' })
  currency!: string;
  @ApiProperty({ example: '4242', description: 'last four digits of the card; 0002 is declined at capture' })
  cardLast4!: string;
}

@ApiTags('orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly downstream: DownstreamClients,
  ) {}

  @Post()
  @HttpCode(201)
  @Roles('orders:write')
  place(@Body() body: PlaceOrderDto, @Req() req: { user: Principal }) {
    if (!Number.isInteger(body?.amountMinor) || body.amountMinor <= 0) throw new BadRequestException('amountMinor must be a positive integer');
    if (!/^[A-Z]{3}$/.test(body.currency ?? '')) throw new BadRequestException('currency must be an ISO code');
    if (!/^\d{4}$/.test(body.cardLast4 ?? '')) throw new BadRequestException('cardLast4 must be four digits');
    const userId = req.user.preferred_username ?? req.user.sub ?? 'unknown';
    return this.orders.place(userId, { amountMinor: body.amountMinor, currency: body.currency, cardLast4: body.cardLast4 });
  }

  @Get()
  @Roles('orders:read')
  @ApiQuery({ name: 'limit', required: false })
  list(@Query('limit') limit?: string) {
    return this.orders.list(Number(limit ?? 50));
  }

  /** `?expand=payment` adds the hold (payments service) and the ledger lines (ledger service). */
  @Get(':id')
  @Roles('orders:read')
  @ApiQuery({ name: 'expand', required: false, enum: ['payment'] })
  async get(@Param('id', ParseUUIDPipe) id: string, @Query('expand') expand?: string) {
    const order = await this.orders.get(id);
    if (expand !== 'payment') return order;
    const [hold, ledgerLines] = await Promise.all([this.downstream.hold(id), this.downstream.ledgerLines(id)]);
    return { ...order, hold, ledgerLines };
  }
}
