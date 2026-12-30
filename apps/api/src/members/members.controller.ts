import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  type ChangeRoleInput,
  changeRoleSchema,
  idSchema,
  type Member,
  type Role,
} from '@tenantforge/shared';
import { MemberOnly, RequirePermission } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { MembersService } from './members.service.js';

@Controller('members')
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly context: RequestContext,
  ) {}

  @RequirePermission('members:read')
  @Get()
  async list(): Promise<{ members: Member[] }> {
    return { members: await this.members.list() };
  }

  @MemberOnly()
  @Post('leave')
  @HttpCode(204)
  leave(): Promise<void> {
    return this.members.remove(this.context.principal.userId);
  }

  @RequirePermission('members:update')
  @Patch(':userId')
  changeRole(
    @Param('userId', { schema: idSchema }) userId: string,
    @Body({ schema: changeRoleSchema }) body: ChangeRoleInput,
  ): Promise<{ userId: string; role: Role }> {
    return this.members.changeRole(userId, body.role);
  }

  @RequirePermission('members:remove')
  @Delete(':userId')
  @HttpCode(204)
  remove(@Param('userId', { schema: idSchema }) userId: string): Promise<void> {
    return this.members.remove(userId);
  }
}
