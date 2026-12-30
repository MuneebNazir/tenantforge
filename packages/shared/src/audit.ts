/** What the audit log records. */
export const AUDIT_ACTIONS = [
  'workspace.renamed',
  'member.role_changed',
  'member.removed',
  'member.left',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
