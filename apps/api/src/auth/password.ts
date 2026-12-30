import { randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** argon2id with a random salt; the parameters are stored in the returned string. */
export function hashPassword(password: string): Promise<string> {
  // OWASP's minimum for argon2id: 19 MiB, 2 iterations, 1 lane. argon2id is the default algorithm.
  return hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
}

// The hash of a password nobody knows, made with the same parameters as real ones.
const dummyHash = hashPassword(randomBytes(32).toString('hex'));

/**
 * Checks a password against a user's hash. Without a hash (unknown user) it does the same work
 * and returns false, so the response time does not reveal which emails have an account.
 */
export async function verifyPassword(
  passwordHash: string | undefined,
  password: string,
): Promise<boolean> {
  const matches = await verify(passwordHash ?? (await dummyHash), password);
  return matches && passwordHash !== undefined;
}
