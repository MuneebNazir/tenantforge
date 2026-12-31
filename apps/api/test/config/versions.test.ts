import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from '@jest/globals';

const read = (path: string) =>
  readFileSync(resolve(import.meta.dirname, '../../../..', path), 'utf8');
const all = (path: string, pattern: RegExp) => [
  ...new Set([...read(path).matchAll(pattern)].map((match) => match[1])),
];

it('CI tests against the versions that run locally and in the images', () => {
  const services = all('docker-compose.yml', /^\s+image: (\S+)$/gm);
  expect(services).toHaveLength(3);
  expect(all('.github/workflows/ci.yml', /^\s+image: (\S+)$/gm)).toEqual(services);

  const [node] = all('.github/actions/setup/action.yml', /node-version: (\S+)/g);
  expect(node).toMatch(/^\d+\.\d+\.\d+$/);
  for (const app of ['api', 'web']) {
    expect(all(`apps/${app}/Dockerfile`, /^FROM node:(\S+)/gm)).toEqual([`${node}-alpine`]);
  }
});
