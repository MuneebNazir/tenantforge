import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ApiKeyAuthenticator } from './api-key-authenticator.js';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { OriginGuard } from './origin.guard.js';
import { PermissionGuard } from './permission.guard.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { SessionCookies } from './session-cookies.js';

@Module({
  imports: [WorkspacesModule],
  controllers: [AuthController],
  providers: [
    // Global guards run in this order.
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    AccessTokenService,
    ApiKeyAuthenticator,
    AuthService,
    RefreshTokenService,
    SessionCookies,
  ],
})
export class AuthModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(cookieParser()).forRoutes('{*path}');
  }
}
