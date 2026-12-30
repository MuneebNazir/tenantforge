import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { ContextModule } from './context/context.module.js';
import { DbModule } from './db/index.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { RedisModule } from './redis/redis.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

@Module({
  imports: [
    ConfigModule,
    DbModule,
    RedisModule,
    ContextModule,
    HttpModule,
    AuthModule,
    HealthModule,
    WorkspacesModule,
  ],
})
export class AppModule {}
