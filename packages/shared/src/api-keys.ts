import { z } from 'zod';
import { idSchema, nameSchema } from './schemas.js';

/** What an API key may do. `projects:write` does not include reading. */
export const API_KEY_SCOPES = ['projects:read', 'projects:write'] as const;
export const apiKeyScopeSchema = z.enum(API_KEY_SCOPES);
export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>;

/** The longest time an old key keeps working after a rotation: 7 days. */
export const MAX_GRACE_PERIOD_SECONDS = 7 * 24 * 60 * 60;

export const createApiKeySchema = z.object({
  name: nameSchema,
  scopes: z
    .array(apiKeyScopeSchema)
    .min(1)
    .refine((scopes) => new Set(scopes).size === scopes.length, 'List each scope once'),
  /** Without one, the key works until it is revoked. */
  expiresAt: z.iso
    .datetime({ offset: true })
    .refine((value) => Date.parse(value) > Date.now(), 'Must be in the future')
    .optional(),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

/** The body may be left out: the old key then stops working at once. */
export const rotateApiKeySchema = z
  .object({ gracePeriodSeconds: z.int().min(0).max(MAX_GRACE_PERIOD_SECONDS).default(0) })
  .prefault({});
export type RotateApiKeyInput = z.infer<typeof rotateApiKeySchema>;

export const apiKeyStatusSchema = z.enum(['active', 'expired', 'revoked']);
export type ApiKeyStatus = z.infer<typeof apiKeyStatusSchema>;

export const apiKeySchema = z.object({
  id: idSchema,
  name: nameSchema,
  /** The first 12 characters of the key, to recognise it by. */
  prefix: z.string().length(12),
  scopes: z.array(apiKeyScopeSchema),
  status: apiKeyStatusSchema,
  /** The key this one replaced, if any. */
  rotatedFrom: idSchema.nullable(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
  expiresAt: z.iso.datetime().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

/** The answer to creating or rotating: the only two that hold the full key. */
export const issuedApiKeySchema = apiKeySchema.extend({
  key: z.string().regex(/^tf_live_[0-9A-Za-z]{43}$/),
});
export type IssuedApiKey = z.infer<typeof issuedApiKeySchema>;
