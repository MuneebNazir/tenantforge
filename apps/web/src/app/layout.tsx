import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'TenantForge',
  description: 'A multi-tenant B2B SaaS core',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="font-sans">
      <body className="min-h-svh antialiased">{children}</body>
    </html>
  );
}
