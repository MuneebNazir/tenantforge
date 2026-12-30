import type { Permission } from '@tenantforge/shared';
import {
  ChartColumnIcon,
  FlaskConicalIcon,
  FolderKanbanIcon,
  KeyRoundIcon,
  type LucideIcon,
  ScrollTextIcon,
  UsersIcon,
} from 'lucide-react';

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
  { href: '/usage', label: 'Usage', icon: ChartColumnIcon, permission: 'usage:read' },
  { href: '/playground', label: 'Playground', icon: FlaskConicalIcon, permission: 'usage:read' },
  { href: '/audit-log', label: 'Audit log', icon: ScrollTextIcon, permission: 'audit_log:read' },
];
