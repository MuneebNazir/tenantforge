import { hash } from '@node-rs/argon2';

/** argon2id with a random salt; the parameters are stored in the returned string. */
export function hashPassword(password: string): Promise<string> {
  // OWASP's minimum for argon2id: 19 MiB, 2 iterations, 1 lane. argon2id is the default algorithm.
  return hash(password, { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
}
