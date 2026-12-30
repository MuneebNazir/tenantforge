import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AccessTokenService } from './access-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OriginGuard } from './origin.guard.js';
import { RefreshTokenService } from './refresh-token.service.js';
import { SessionCookies } from './session-cookies.js';

@Module({
  controllers: [AuthController],
  providers: [
    { provide: APP_GUARD, useClass: OriginGuard },
    AccessTokenService,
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
