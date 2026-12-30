import type { Metadata } from 'next';
import { CenteredPage } from '@/components/centered-page';
import { TextLink } from '@/components/text-link';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <CenteredPage title="Page not found" description="There is nothing at this address.">
      <TextLink href="/">Go to your workspace</TextLink>
    </CenteredPage>
  );
}
