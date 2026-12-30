import coreWebVitals from 'eslint-config-next/core-web-vitals';
import { defineConfig } from 'eslint/config';
import base from '../../eslint.base.mjs';

export default defineConfig(base, coreWebVitals, {
  files: ['**/*.config.mjs'],
  rules: { 'import/no-anonymous-default-export': 'off' },
});
