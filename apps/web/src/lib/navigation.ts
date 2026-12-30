import type { Permission } from '@tenantforge/shared';
import { FolderKanbanIcon, KeyRoundIcon, type LucideIcon, UsersIcon } from 'lucide-react';

interface NavigationItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Without it the page has nothing to show, so there is no link to it. */
  permission: Permission;
}

export const NAVIGATION: readonly NavigationItem[] = [
  { href: '/projects', label: 'Projects', icon: FolderKanbanIcon, permission: 'projects:read' },
  { href: '/members', label: 'Members', icon: UsersIcon, permission: 'members:read' },
  { href: '/api-keys', label: 'API keys', icon: KeyRoundIcon, permission: 'api_keys:read' },
];
