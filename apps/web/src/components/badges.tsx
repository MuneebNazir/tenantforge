import type { Plan, Role } from '@tenantforge/shared';
import { ROLE_LABELS } from '@/lib/labels';
import { Badge } from './ui/badge';

export const RoleBadge = ({ role }: { role: Role }) => (
  <Badge variant="outline">{ROLE_LABELS[role]}</Badge>
);

export const PlanBadge = ({ plan }: { plan: Plan }) => (
  <Badge variant={plan === 'PRO' ? 'default' : 'secondary'}>
    <span className="sr-only">Plan: </span>
    {plan === 'PRO' ? 'Pro' : 'Free'}
  </Badge>
);
