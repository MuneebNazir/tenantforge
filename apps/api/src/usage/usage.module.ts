import { Module } from '@nestjs/common';
import { UsageFlusher } from './usage-flusher.js';
import { UsageRecorder } from './usage-recorder.js';

@Module({ providers: [UsageRecorder, UsageFlusher], exports: [UsageRecorder] })
export class UsageModule {}
