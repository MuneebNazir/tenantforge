import type { ReactNode } from 'react';
import { Brand } from './brand';

interface CenteredPageProps {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}

/** The layout of the pages outside a workspace: signing in, invitations, choosing a workspace. */
export function CenteredPage({ title, description, children, footer }: CenteredPageProps) {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/60 px-4 py-10">
      <Brand />
      <div className="grid w-full max-w-sm gap-5 rounded-xl border bg-card p-6 text-sm shadow-xs">
        <div className="grid gap-1.5">
          <h1 className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere">{title}</h1>
          {description && <div className="text-muted-foreground wrap-anywhere">{description}</div>}
        </div>
        {children}
      </div>
      {footer && <div className="text-sm text-muted-foreground">{footer}</div>}
    </main>
  );
}
