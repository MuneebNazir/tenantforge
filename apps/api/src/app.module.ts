import { Module } from '@nestjs/common';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { ContextModule } from './context/context.module.js';
import { DbModule } from './db/index.js';
import { HealthModule } from './health/health.module.js';
import { HttpModule } from './http/http.module.js';
import { InvitationsModule } from './invitations/invitations.module.js';
import { MembersModule } from './members/members.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RedisModule } from './redis/redis.module.js';
import { V1Module } from './v1/v1.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

@Module({
  imports: [
    ConfigModule,
    DbModule,
    RedisModule,
    RateLimitModule,
    ContextModule,
    HttpModule,
    AuditModule,
    AuthModule,
    HealthModule,
    WorkspacesModule,
    MembersModule,
    InvitationsModule,
    ProjectsModule,
    ApiKeysModule,
    V1Module,
  ],
})
export class AppModule {}
