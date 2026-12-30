import { randomBytes } from 'node:crypto';

const MAX_LENGTH = 40; // Leaves room for a suffix within the 48 characters a slug may have.

/** "Müller & Söhne" becomes "muller-sohne". Names without usable characters become "workspace". */
export function slugFromName(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
  return slug.length >= 3 ? slug : 'workspace';
}

export function withRandomSuffix(slug: string): string {
  return `${slug}-${randomBytes(3).toString('hex')}`;
}
