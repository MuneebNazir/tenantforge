import { z } from 'zod';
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

export const tenantSchema = z.object({
  id: idSchema,
  name: nameSchema,
  slug: slugSchema,
  plan: planSchema,
  createdAt: z.iso.datetime(),
});
export type Tenant = z.infer<typeof tenantSchema>;

export const membershipSchema = z.object({
  tenantId: idSchema,
  userId: idSchema,
  role: roleSchema,
  createdAt: z.iso.datetime(),
});
export type Membership = z.infer<typeof membershipSchema>;

export const projectSchema = z.object({
  id: idSchema,
  tenantId: idSchema,
  name: nameSchema,
  createdBy: idSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Project = z.infer<typeof projectSchema>;

export const serviceStatusSchema = z.enum(['up', 'down']);
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  database: serviceStatusSchema,
  redis: serviceStatusSchema,
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** The body of every response with an error status, except GET /health. */
export const errorResponseSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
