import { z } from 'zod';
import { AUDIT_ACTIONS } from './audit.js';
import { planSchema } from './plans.js';
import { roleSchema } from './roles.js';

export const idSchema = z.uuid();

/** Emails and slugs are citext in Postgres; lower-casing here keeps API output consistent. */
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(48)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use letters, digits and single hyphens');

export const nameSchema = z.string().trim().min(1).max(120);

/** The upper limit keeps a huge input from tying up the password hash. */
export const passwordSchema = z.string().min(8).max(128);

export const userSchema = z.object({ id: idSchema, email: emailSchema, name: nameSchema });
export type User = z.infer<typeof userSchema>;

export const userResponseSchema = z.object({ user: userSchema });
export type UserResponse = z.infer<typeof userResponseSchema>;

export const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: nameSchema,
});
export type SignupInput = z.infer<typeof signupSchema>;

/** Only an upper limit on the password, so the rules for new ones can change later. */
export const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(128) });
export type LoginInput = z.infer<typeof loginSchema>;

export const tenantSchema = z.object({
  id: idSchema,
  name: nameSchema,
  slug: slugSchema,
  plan: planSchema,
  createdAt: z.iso.datetime(),
});
export type Tenant = z.infer<typeof tenantSchema>;

/** One of a user's workspaces and their role in it. */
export const workspaceMembershipSchema = z.object({
  tenant: tenantSchema.omit({ createdAt: true }),
  role: roleSchema,
});
export type WorkspaceMembership = z.infer<typeof workspaceMembershipSchema>;

/** `activeTenant` and `role` are null without a workspace, or after leaving the active one. */
export const meResponseSchema = z.object({
  user: userSchema,
  memberships: z.array(workspaceMembershipSchema),
  activeTenant: workspaceMembershipSchema.shape.tenant.nullable(),
  role: roleSchema.nullable(),
});
export type MeResponse = z.infer<typeof meResponseSchema>;

export const switchTenantSchema = z.object({ tenantId: idSchema });
export type SwitchTenantInput = z.infer<typeof switchTenantSchema>;

/** Without a slug, one is made from the name. */
export const createWorkspaceSchema = z.object({ name: nameSchema, slug: slugSchema.optional() });
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const renameWorkspaceSchema = z.object({ name: nameSchema });
export type RenameWorkspaceInput = z.infer<typeof renameWorkspaceSchema>;

export const membershipSchema = z.object({
  tenantId: idSchema,
  userId: idSchema,
  role: roleSchema,
  createdAt: z.iso.datetime(),
});
export type Membership = z.infer<typeof membershipSchema>;

export const memberSchema = z.object({
  userId: idSchema,
  email: emailSchema,
  name: nameSchema,
  role: roleSchema,
  joinedAt: z.iso.datetime(),
});
export type Member = z.infer<typeof memberSchema>;

export const changeRoleSchema = z.object({ role: roleSchema });
export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;

export const invitationSchema = z.object({
  id: idSchema,
  email: emailSchema,
  role: roleSchema,
  /** A user id. */
  invitedBy: idSchema,
  expiresAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});
export type Invitation = z.infer<typeof invitationSchema>;

/** The answer to creating or resending: the only two that hold the link. It is not stored. */
export const issuedInvitationSchema = invitationSchema.extend({ link: z.url() });
export type IssuedInvitation = z.infer<typeof issuedInvitationSchema>;

export const createInvitationSchema = z.object({ email: emailSchema, role: roleSchema });
export type CreateInvitationInput = z.infer<typeof createInvitationSchema>;

export const invitationTokenSchema = z.object({ token: z.string().min(1).max(200) });
export type InvitationTokenInput = z.infer<typeof invitationTokenSchema>;

/** What anyone with the link may see. The email is masked. */
export const invitationPreviewSchema = z.object({
  tenantName: nameSchema,
  role: roleSchema,
  email: z.string(),
});
export type InvitationPreview = z.infer<typeof invitationPreviewSchema>;

export const projectSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  name: nameSchema,
  /** The user who created it, or null if an API key did. */
  createdBy: idSchema.nullable(),
  createdByApiKeyId: idSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof projectSchema>;

/** For creating and for updating: the name is all a client can set. */
export const projectInputSchema = z.object({ name: nameSchema });
export type ProjectInput = z.infer<typeof projectInputSchema>;

export const auditLogEntrySchema = z.object({
  id: idSchema,
  action: z.enum(AUDIT_ACTIONS),
  /** Null if the user no longer exists. */
  actor: userSchema.nullable(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AuditLogEntry = z.infer<typeof auditLogEntrySchema>;

export const auditLogQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The nextCursor of the previous page. */
  cursor: idSchema.optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

/** Newest first. `nextCursor` is null on the last page. */
export const auditLogPageSchema = z.object({
  entries: z.array(auditLogEntrySchema),
  nextCursor: idSchema.nullable(),
});
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;

export const serviceStatusSchema = z.enum(['up', 'down']);
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

export const healthResponseSchema = z.object({
  /** "degraded": Redis is down. The API still serves /v1 and the dashboard, but nobody can sign in. */
  status: z.enum(['ok', 'degraded', 'error']),
  database: serviceStatusSchema,
  redis: serviceStatusSchema,
  /** Requests this API process did not count against a rate limit, because Redis did not answer. */
  rate_limit_skipped: z.int().min(0),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** The body of every response with an error status, except GET /health. */
export const errorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** How far back GET /usage looks: an hour in steps of a minute, or a day in steps of 15 minutes. */
export const USAGE_RANGES = {
  '1h': { bucketSeconds: 60, bucketCount: 60 },
  '24h': { bucketSeconds: 15 * 60, bucketCount: 96 },
} as const;
export const usageRangeSchema = z.enum(['1h', '24h']);
export type UsageRange = z.infer<typeof usageRangeSchema>;

export const usageQuerySchema = z.object({ range: usageRangeSchema.default('1h') });
export type UsageQuery = z.infer<typeof usageQuerySchema>;

const usageCountSchema = z.int().min(0);

/** Requests to /v1. Buckets are in order, without gaps: one without traffic has zeros. */
export const usageResponseSchema = z.object({
  range: usageRangeSchema,
  bucketSeconds: z.int(),
  buckets: z.array(
    z.object({
      /** A whole multiple of `bucketSeconds` in UTC. The last bucket is still being filled. */
      start: z.iso.datetime(),
      allowed: usageCountSchema,
      blocked: usageCountSchema,
    }),
  ),
  totals: z.object({ allowed: usageCountSchema, blocked: usageCountSchema }),
  /** False if Redis did not answer, so that the latest minutes are missing. */
  complete: z.boolean(),
});
export type UsageResponse = z.infer<typeof usageResponseSchema>;

/** What the tenant has used of its /v1 rate limit in the window that ends now. */
export const liveUsageResponseSchema = z.object({
  plan: planSchema,
  limit: z.int(),
  used: usageCountSchema,
  remaining: usageCountSchema,
  windowSeconds: z.number(),
});
export type LiveUsageResponse = z.infer<typeof liveUsageResponseSchema>;
