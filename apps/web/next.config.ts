import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { API_INTERNAL_URL } from './src/lib/api-url';

const config: NextConfig = {
  // Stops `next dev` from writing an AGENTS.md; the root CLAUDE.md covers this repo.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // The workspace root; without this Next can pick up an unrelated lockfile higher up.
  turbopack: { root: resolve(import.meta.dirname, '../..') },
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  // Set in the Dockerfile: a server with only the packages it needs. `next start` cannot run that one.
  output: process.env.NEXT_OUTPUT === 'standalone' ? 'standalone' : undefined,
  poweredByHeader: false,

  // The browser reaches the API only through here, so its cookies belong to this origin.
  // `next build` saves the destination: set API_INTERNAL_URL for the build too. src/proxy.ts sets the
  // headers. It does not do the rewriting, because Next.js then tells the browser the destination.
  rewrites: () =>
    Promise.resolve([{ source: '/api/:path*', destination: `${API_INTERNAL_URL}/:path*` }]),

  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          // Invitation links hold a token, so no other site may see the address of a page.
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ]),
};

export default config;
