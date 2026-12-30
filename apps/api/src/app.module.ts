import { Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module.js';
import { DbModule } from './db/index.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({ imports: [ConfigModule, DbModule, RedisModule, HttpModule, HealthModule] })
export class AppModule {}
