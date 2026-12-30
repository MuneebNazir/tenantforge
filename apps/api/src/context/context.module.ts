import { Global, Module } from '@nestjs/common';
import { ClsModule } from 'nestjs-cls';
import { RequestContext } from './request-context.js';
import { TenantDb } from './tenant-db.js';

@Global()
@Module({
  imports: [ClsModule.forRoot({ middleware: { mount: true } })],
  providers: [RequestContext, TenantDb],
  exports: [RequestContext, TenantDb],
})
export class ContextModule {}
