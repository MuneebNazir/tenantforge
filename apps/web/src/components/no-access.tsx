import { LockIcon } from 'lucide-react';
import { EmptyState } from './empty-state';
import { PageHeader } from './page-header';

/** For someone who opened the address of a page that their role cannot see. */
export function NoAccess({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState icon={LockIcon} title="Your role cannot see this page">
        Owners and admins can. Ask one of them if you need it.
      </EmptyState>
    </>
  );
}
