import { describe, expect, it } from '@jest/globals';
import {
  createApiKeySchema,
  createWorkspaceSchema,
  loginSchema,
  signupSchema,
} from '@tenantforge/shared';
import type { z } from 'zod';
import { fieldErrors } from '@/lib/form-errors';

const errorsOf = (schema: z.ZodType, value: unknown) =>
  fieldErrors(schema.safeParse(value).error?.issues ?? []);

describe('fieldErrors', () => {
  it('says what to do, per field', () => {
    expect(errorsOf(signupSchema, { name: ' ', email: 'ann', password: 'short' })).toEqual({
      name: 'Fill this in.',
      email: 'Enter an email address, such as ann@example.com.',
      password: 'Use at least 8 characters.',
    });
    expect(errorsOf(loginSchema, { email: 'ann@example.com', password: '' })).toEqual({
      password: 'Fill this in.',
    });
    expect(errorsOf(createWorkspaceSchema, { name: 'x'.repeat(121) })).toEqual({
      name: 'Use at most 120 characters.',
    });
    expect(errorsOf(createApiKeySchema, { name: 'CI', scopes: [] })).toEqual({
      scopes: 'Choose at least one.',
    });
  });

  it('is empty for valid input', () => {
    expect(errorsOf(loginSchema, { email: 'ann@example.com', password: 'x' })).toEqual({});
  });
});
