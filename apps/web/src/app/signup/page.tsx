import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CenteredPage } from '@/components/centered-page';
import { TextLink } from '@/components/text-link';
import { safePath, withNext } from '@/lib/safe-path';
import { getLiveSession } from '@/lib/server/api';
import { SignupForm } from './signup-form';

export const metadata: Metadata = { title: 'Create an account' };

export default async function SignupPage({ searchParams }: PageProps<'/signup'>) {
  const next = safePath((await searchParams).next);
  if (await getLiveSession()) {
    redirect(next);
  }
  const invited = next.startsWith('/invite/');
  return (
    <CenteredPage
      title="Create an account"
      description={invited && 'Use the email address your invitation was sent to.'}
      footer={
        <>
          Have an account? <TextLink href={withNext('/login', next)}>Sign in</TextLink>
        </>
      }
    >
      <SignupForm next={next} />
    </CenteredPage>
  );
}
