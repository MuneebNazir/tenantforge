/** What the audit log records. */
export const AUDIT_ACTIONS = ['workspace.renamed'] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
