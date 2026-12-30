import { Module } from '@nestjs/common';
import { RateLimitModule } from '../rate-limit/rate-limit.module.js';
import { UsageFlusher } from './usage-flusher.js';
import { UsageRecorder } from './usage-recorder.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  imports: [RateLimitModule],
  controllers: [UsageController],
  providers: [UsageRecorder, UsageFlusher, UsageService],
  exports: [UsageRecorder],
})
export class UsageModule {}
