import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '@saga/auth';

@ApiExcludeController()
@Controller()
export class HealthController {
  @Public()
  @Get('healthz')
  health() {
    return { status: 'ok' };
  }
}
