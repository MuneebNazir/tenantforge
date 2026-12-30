import { randomBytes } from 'node:crypto';

const PREFIX = 'tf_live_';
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Enough base62 digits for any 32 bytes; shorter numbers are padded, so every key is as long. */
const LENGTH = 43;

/** Tells apart the keys in a list. Holds 4 of the 43 random characters. */
export const KEY_PREFIX_LENGTH = 12;

/** A new key: "tf_live_" and 32 random bytes in base62. */
export function generateApiKey(): string {
  return PREFIX + base62(randomBytes(32));
}

export function base62(bytes: Buffer): string {
  let value = BigInt(`0x${bytes.toString('hex')}`);
  let digits = '';
  while (value > 0n) {
    digits = DIGITS[Number(value % 62n)]! + digits;
    value /= 62n;
  }
  return digits.padStart(LENGTH, '0');
}
