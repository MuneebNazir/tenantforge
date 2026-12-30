import { Controller, Get } from '@nestjs/common';
import { ApiKeyOnly } from '../context/access.js';

@Controller('v1/ping')
export class V1PingController {
  /** Tells a client that its key works. */
  @ApiKeyOnly()
  @Get()
  ping(): { ok: true } {
    return { ok: true };
  }
}
