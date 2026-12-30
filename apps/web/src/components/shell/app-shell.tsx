'use client';

import {
  hasPermission,
  type User,
  type WorkspaceMembership,
} from '@tenantforge/shared';
import { MenuIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useState } from 'react';
import { NAVIGATION } from '@/lib/navigation';
import { cn } from '@/lib/utils';
import { Brand } from '../brand';
import { Button } from '../ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '../ui/sheet';
import { UserMenu } from './user-menu';
import { WorkspaceSwitcher } from './workspace-switcher';

interface AppShellProps {
  user: User;
  active: WorkspaceMembership;
  memberships: WorkspaceMembership[];
  children: ReactNode;
}

export function AppShell({ user, active, memberships, children }: AppShellProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const sidebar = (
    <div className="flex h-full flex-col gap-4 p-3">
      <div className="px-2 pt-2">
        <Brand />
      </div>
      <WorkspaceSwitcher active={active} memberships={memberships} />
      <Navigation active={active} onNavigate={() => setMenuOpen(false)} />
      <div className="mt-auto border-t pt-2">
        <UserMenu user={user} />
      </div>
    </div>
  );
  return (
    <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="fixed top-2 left-2 z-50 -translate-y-20 rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground focus:translate-y-0"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-svh border-r bg-sidebar md:block">{sidebar}</aside>
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b bg-background px-4 py-2 md:hidden">
        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetTrigger asChild>
            <Button variant="outline" size="icon-lg" aria-label="Open menu">
              <MenuIcon aria-hidden />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="gap-0 bg-sidebar">
            <SheetTitle className="sr-only">Menu</SheetTitle>
            <SheetDescription className="sr-only">
              Pages, workspaces and your account
            </SheetDescription>
            {sidebar}
          </SheetContent>
        </Sheet>
        <span className="min-w-0 truncate text-sm font-medium">{active.tenant.name}</span>
      </header>
      <main id="content" tabIndex={-1} className="min-w-0 outline-none">
        <div className="mx-auto grid max-w-5xl gap-6 px-4 py-6 md:px-8 md:py-8">{children}</div>
      </main>
    </div>
  );
}

function Navigation({ active, onNavigate }: Pick<AppShellProps, 'active'> & { onNavigate: () => void }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Workspace">
      <ul className="grid gap-0.5">
        {NAVIGATION.filter(({ permission }) => hasPermission(active.role, permission)).map(
          ({ href, label, icon: Icon }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={pathname === href ? 'page' : undefined}
                onClick={onNavigate}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground outline-none hover:bg-foreground/5 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
                  'aria-[current=page]:bg-foreground/7 aria-[current=page]:font-medium aria-[current=page]:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}
