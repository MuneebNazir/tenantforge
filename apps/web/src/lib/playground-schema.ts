import { z } from 'zod';

const MAX_REQUESTS = 200;
const MAX_PER_SECOND = 50;

const count = (max: number) =>
  z.coerce.number('Enter a number').int('Use a whole number').min(1).max(max);

export const playgroundSchema = z.object({
  /** Any visible characters: trying a wrong key is allowed, and the API then refuses it. */
  key: z
    .string()
    .trim()
    .min(1)
    .regex(/^[\x21-\x7e]+$/, 'This is not an API key'),
  count: count(MAX_REQUESTS),
  mode: z.enum(['burst', 'paced']),
  perSecond: count(MAX_PER_SECOND),
  waitAndRetry: z.boolean(),
});
export type PlaygroundInput = z.infer<typeof playgroundSchema>;
