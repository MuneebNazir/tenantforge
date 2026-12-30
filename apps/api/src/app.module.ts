import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { DbModule } from './db/index.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { RedisModule } from './redis/redis.module.js';

@Module({ imports: [ConfigModule, DbModule, RedisModule, HttpModule, AuthModule, HealthModule] })
export class AppModule {}
