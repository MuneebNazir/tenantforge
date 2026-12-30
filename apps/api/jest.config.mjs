/**
 * NestJS 12 is ESM-only, so Jest runs in native ESM mode: the test script sets
 * --experimental-vm-modules and ts-jest emits ES modules. Import describe/it/expect/jest
 * from '@jest/globals'.
 *
 * @type {import('jest').Config}
 */
export default {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/test/setup/global-setup.mjs',
  setupFiles: ['<rootDir>/test/setup/setup-files.mjs'],
  // Test files share one database.
  maxWorkers: 1,
  testMatch: ['<rootDir>/test/**/*.test.ts'],
  extensionsToTreatAsEsm: ['.ts'],
  transform: { '^.+\\.ts$': ['ts-jest', { useESM: true }] },
  // Source files import each other as './x.js' (NodeNext); map that back to the .ts file.
  moduleNameMapper: { '^(\\.{1,2}/.*)\\.js$': '$1' },
};
