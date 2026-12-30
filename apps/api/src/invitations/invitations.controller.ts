import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  type CreateInvitationInput,
  createInvitationSchema,
  idSchema,
  type Invitation,
  type InvitationPreview,
  type InvitationTokenInput,
  invitationTokenSchema,
  type WorkspaceMembership,
} from '@tenantforge/shared';
import { LoginOnly, Public, RequirePermission } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { InvitationsService } from './invitations.service.js';

@Controller('invitations')
export class InvitationsController {
  constructor(
    private readonly invitations: InvitationsService,
    private readonly context: RequestContext,
  ) {}

  @RequirePermission('invitations:read')
  @Get()
  async list(): Promise<{ invitations: Invitation[] }> {
    return { invitations: await this.invitations.listPending() };
  }

  @RequirePermission('invitations:create')
  @Post()
  create(
    @Body({ schema: createInvitationSchema }) body: CreateInvitationInput,
  ): Promise<Invitation> {
    return this.invitations.create(body);
  }

  @Public()
  @Get('preview')
  @Header('Cache-Control', 'no-store')
  preview(
    @Query({ schema: invitationTokenSchema }) query: InvitationTokenInput,
  ): Promise<InvitationPreview> {
    return this.invitations.preview(query.token);
  }

  /** Does not make the workspace active; the client calls /auth/switch-tenant for that. */
  @LoginOnly()
  @Post('accept')
  @HttpCode(200)
  accept(
    @Body({ schema: invitationTokenSchema }) body: InvitationTokenInput,
  ): Promise<WorkspaceMembership> {
    return this.invitations.accept(this.context.login.userId, body.token);
  }

  @RequirePermission('invitations:create')
  @Post(':id/resend')
  @HttpCode(200)
  resend(@Param('id', { schema: idSchema }) id: string): Promise<Invitation> {
    return this.invitations.resend(id);
  }

  @RequirePermission('invitations:revoke')
  @Delete(':id')
  @HttpCode(204)
  revoke(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    return this.invitations.revoke(id);
  }
}
