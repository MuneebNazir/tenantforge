import { resolve } from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  // Stops `next dev` from writing an AGENTS.md; the root CLAUDE.md covers this repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The workspace root; without this Next can pick up an unrelated lockfile higher up.
  turbopack: { root: resolve(import.meta.dirname, '../..') },
};

export default config;
