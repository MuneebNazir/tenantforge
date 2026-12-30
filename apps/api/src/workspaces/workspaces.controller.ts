import { Body, Controller, Get, Patch, Post } from '@nestjs/common';
import {
  type CreateWorkspaceInput,
  createWorkspaceSchema,
  type RenameWorkspaceInput,
  renameWorkspaceSchema,
  type WorkspaceMembership,
} from '@tenantforge/shared';
import { LoginOnly, RequirePermission } from '../context/access.js';
import { RequestContext } from '../context/request-context.js';
import { WorkspacesService } from './workspaces.service.js';

@Controller('workspaces')
export class WorkspacesController {
  constructor(
    private readonly workspaces: WorkspacesService,
    private readonly context: RequestContext,
  ) {}

  @LoginOnly('own_memberships')
  @Get()
  async list(): Promise<{ workspaces: WorkspaceMembership[] }> {
    return { workspaces: await this.workspaces.listFor(this.context.login.userId) };
  }

  /** Does not make the new workspace active; the client calls /auth/switch-tenant for that. */
  @LoginOnly('new')
  @Post()
  create(
    @Body({ schema: createWorkspaceSchema }) body: CreateWorkspaceInput,
  ): Promise<WorkspaceMembership> {
    return this.workspaces.create(this.context.login.userId, body);
  }

  @RequirePermission('tenant:update')
  @Patch('current')
  rename(
    @Body({ schema: renameWorkspaceSchema }) body: RenameWorkspaceInput,
  ): Promise<WorkspaceMembership['tenant']> {
    return this.workspaces.rename(body.name);
  }
}
