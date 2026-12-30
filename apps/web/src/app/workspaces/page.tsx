import type { Metadata } from 'next';
import { CenteredPage } from '@/components/centered-page';
import { CreateWorkspaceForm } from '@/components/create-workspace-dialog';
import { SignOutButton } from '@/components/sign-out-button';
import { requireSession } from '@/lib/server/api';
import { WorkspaceList } from './workspace-list';

export const metadata: Metadata = { title: 'Workspaces' };

/** For someone without an active workspace: a new account, or a member who was removed from it. */
export default async function WorkspacesPage() {
  const { user, memberships, activeTenant } = await requireSession();
  const none = memberships.length === 0;
  return (
    <CenteredPage
      title={none ? 'Create your first workspace' : 'Choose a workspace'}
      description={
        none
          ? 'Projects, members and API keys belong to a workspace. If a colleague invited you, open the link in that email instead.'
          : !activeTenant && 'You are no longer a member of the workspace you had open.'
      }
      footer={
        <span className="flex flex-wrap items-center justify-center gap-x-2">
          Signed in as {user.email}
          <SignOutButton variant="link" className="px-1" />
        </span>
      }
    >
      {!none && <WorkspaceList memberships={memberships} activeId={activeTenant?.id} />}
      {none ? (
        <CreateWorkspaceForm />
      ) : (
        <details className="border-t pt-4">
          <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Create another workspace
          </summary>
          <CreateWorkspaceForm className="mt-4 grid gap-4" />
        </details>
      )}
    </CenteredPage>
  );
}
