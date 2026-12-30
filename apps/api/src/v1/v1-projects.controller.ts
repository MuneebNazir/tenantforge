import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  idSchema,
  type Project,
  type ProjectInput,
  projectInputSchema,
} from '@tenantforge/shared';
import { RequireScope } from '../context/access.js';
import { ProjectsService } from '../projects/projects.service.js';

@Controller('v1/projects')
export class V1ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @RequireScope('projects:read')
  @Get()
  async list(): Promise<{ projects: Project[] }> {
    return { projects: await this.projects.list() };
  }

  @RequireScope('projects:write')
  @Post()
  create(@Body({ schema: projectInputSchema }) body: ProjectInput): Promise<Project> {
    return this.projects.create(body);
  }

  @RequireScope('projects:read')
  @Get(':id')
  get(@Param('id', { schema: idSchema }) id: string): Promise<Project> {
    return this.projects.get(id);
  }

  @RequireScope('projects:write')
  @Patch(':id')
  update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: projectInputSchema }) body: ProjectInput,
  ): Promise<Project> {
    return this.projects.update(id, body);
  }

  @RequireScope('projects:write')
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    return this.projects.remove(id);
  }
}
