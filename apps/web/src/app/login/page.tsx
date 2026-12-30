import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { CenteredPage } from '@/components/centered-page';
import { TextLink } from '@/components/text-link';
import { safePath, withNext } from '@/lib/safe-path';
import { getLiveSession } from '@/lib/server/api';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: PageProps<'/login'>) {
  const next = safePath((await searchParams).next);
  if (await getLiveSession()) {
    redirect(next);
  }
  return (
    <CenteredPage
      title="Sign in"
      description={next.startsWith('/invite/') && 'Sign in to accept your invitation.'}
      footer={
        <>
          No account yet? <TextLink href={withNext('/signup', next)}>Create one</TextLink>
        </>
      }
    >
      <LoginForm next={next} />
    </CenteredPage>
  );
}
