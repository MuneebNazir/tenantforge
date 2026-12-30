import { createHash, randomBytes } from 'node:crypto';

/** A secret to hand out once: 32 random bytes. Store only its hash. */
export function generateSecretToken(): string {
  return randomBytes(32).toString('base64url');
}

/** A plain SHA-256 is enough here: the input is random, so it cannot be guessed from the hash. */
export function hashSecretToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
