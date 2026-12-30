import { Injectable, NotFoundException } from '@nestjs/common';
import type { Project, ProjectInput } from '@tenantforge/shared';
import { and, desc, eq } from 'drizzle-orm';
import { TenantDb } from '../context/tenant-db.js';
import { projects } from '../db/index.js';

/** Serves the dashboard and /v1. Another tenant's project is reported exactly like one that does not exist. */
@Injectable()
export class ProjectsService {
  constructor(private readonly tenantDb: TenantDb) {}

  list(): Promise<Project[]> {
    return this.tenantDb.run(async (tx, { tenantId }) => {
      const rows = await tx
        .select()
        .from(projects)
        .where(eq(projects.tenantId, tenantId))
        .orderBy(desc(projects.createdAt), desc(projects.id));
      return rows.map(toResponse);
    });
  }

  get(id: string): Promise<Project> {
    return this.tenantDb.run(async (tx, { tenantId }) => {
      const [row] = await tx.select().from(projects).where(projectOf(tenantId, id));
      return found(row);
    });
  }

  create({ name }: ProjectInput): Promise<Project> {
    return this.tenantDb.run(async (tx, principal) => {
      const creator =
        principal.kind === 'user'
          ? { createdBy: principal.userId }
          : { createdByApiKeyId: principal.apiKeyId };
      const [row] = await tx
        .insert(projects)
        .values({ tenantId: principal.tenantId, name, ...creator })
        .returning();
      return found(row);
    });
  }

  update(id: string, { name }: ProjectInput): Promise<Project> {
    return this.tenantDb.run(async (tx, { tenantId }) => {
      const [row] = await tx
        .update(projects)
        .set({ name })
        .where(projectOf(tenantId, id))
        .returning();
      return found(row);
    });
  }

  async remove(id: string): Promise<void> {
    await this.tenantDb.run(async (tx, { tenantId }) => {
      const [row] = await tx.delete(projects).where(projectOf(tenantId, id)).returning();
      return found(row);
    });
  }
}

const projectOf = (tenantId: string, id: string) =>
  and(eq(projects.tenantId, tenantId), eq(projects.id, id));

function found(row: typeof projects.$inferSelect | undefined): Project {
  if (!row) {
    throw new NotFoundException('Project not found', { errorCode: 'PROJECT_NOT_FOUND' });
  }
  return toResponse(row);
}

function toResponse(row: typeof projects.$inferSelect): Project {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
