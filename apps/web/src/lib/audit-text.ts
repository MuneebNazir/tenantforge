import { type AuditLogEntry, roleSchema } from '@tenantforge/shared';
import { ROLE_LABELS } from './labels';

/**
 * An entry of the audit log in words. `names` has the current members by id: the log stores only ids
 * of people. The metadata is free-form, so anything missing from it is left out.
 */
export function describeEntry(
  { action, targetId, metadata }: AuditLogEntry,
  names: ReadonlyMap<string, string>,
): { action: string; details: string } {
  const text = (key: string) => (typeof metadata[key] === 'string' ? metadata[key] : '');
  const role = (key: string) => {
    const parsed = roleSchema.safeParse(metadata[key]);
    return parsed.success ? ROLE_LABELS[parsed.data] : '';
  };
  const person = (targetId && names.get(targetId)) || 'A former member';
  const key = [text('name'), text('prefix') && `${text('prefix')}…`].filter(Boolean).join(', ');
  const invitation = [text('email'), role('role')].filter(Boolean).join(', ');

  switch (action) {
    case 'workspace.renamed':
      return { action: 'Renamed the workspace', details: arrow(text('from'), text('to')) };
    case 'member.role_changed':
      return {
        action: 'Changed a role',
        details: `${person}: ${arrow(role('from'), role('to'))}`,
      };
    case 'member.removed':
      return { action: 'Removed a member', details: [person, role('role')].filter(Boolean).join(', ') };
    case 'member.left':
      return { action: 'Left the workspace', details: role('role') };
    case 'invitation.created':
      return { action: 'Invited someone', details: invitation };
    case 'invitation.resent':
      return { action: 'Resent an invitation', details: invitation };
    case 'invitation.revoked':
      return { action: 'Revoked an invitation', details: invitation };
    case 'invitation.accepted':
      return { action: 'Joined the workspace', details: invitation };
    case 'api_key.created':
      return { action: 'Created an API key', details: key };
    case 'api_key.rotated':
      return { action: 'Rotated an API key', details: key };
    case 'api_key.revoked':
      return { action: 'Revoked an API key', details: key };
    default:
      // An action this version of the web app does not know yet.
      return { action, details: '' };
  }
}

const arrow = (from: string, to: string) => `${from} → ${to}`;
