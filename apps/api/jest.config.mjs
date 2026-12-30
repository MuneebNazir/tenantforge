/**
 * NestJS 12 is ESM-only, so Jest runs in native ESM mode: the test script sets
 * --experimental-vm-modules and ts-jest emits ES modules. Import describe/it/expect/jest
 * from '@jest/globals'.
 *
 * @type {import('jest').Config}
 */
export default {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  extensionsToTreatAsEsm: ['.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { useESM: true }] },
  // Source files import each other as './x.js' (NodeNext); map that back to the .ts file.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
};
