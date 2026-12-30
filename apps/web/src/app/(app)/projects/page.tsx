import type { Project } from '@tenantforge/shared';
import type { Metadata } from 'next';
import { getData, requireWorkspace } from '@/lib/server/api';
import { Projects } from './projects';

export const metadata: Metadata = { title: 'Projects' };

export default async function ProjectsPage() {
  const [{ role }, { projects }] = await Promise.all([
    requireWorkspace(),
    getData<{ projects: Project[] }>('/projects'),
  ]);
  return <Projects projects={projects} role={role} />;
}
