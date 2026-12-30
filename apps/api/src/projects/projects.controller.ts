import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  idSchema,
  type Project,
  type ProjectInput,
  projectInputSchema,
} from '@tenantforge/shared';
import { RequirePermission } from '../context/access.js';
import { ProjectsService } from './projects.service.js';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @RequirePermission('projects:read')
  @Get()
  async list(): Promise<{ projects: Project[] }> {
    return { projects: await this.projects.list() };
  }

  @RequirePermission('projects:create')
  @Post()
  create(@Body({ schema: projectInputSchema }) body: ProjectInput): Promise<Project> {
    return this.projects.create(body);
  }

  @RequirePermission('projects:read')
  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string): Promise<Project> {
    return this.projects.get(id);
  }

  @RequirePermission('projects:update')
  @Patch(':id')
  update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: projectInputSchema }) body: ProjectInput,
  ): Promise<Project> {
    return this.projects.update(id, body);
  }

  @RequirePermission('projects:delete')
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    return this.projects.remove(id);
  }
}
