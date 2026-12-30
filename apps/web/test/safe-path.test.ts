import { describe, expect, it } from '@jest/globals';
import { safePath, withNext } from '@/lib/safe-path';

describe('safePath', () => {
  it.each(['/projects', '/members?tab=pending', '/invite/abc_-123', '/usage#today'])(
    'accepts %s',
    (path) => expect(safePath(path)).toBe(path),
  );

  it.each([
    'https://evil.example',
    '//evil.example',
    '///evil.example',
    '/\\evil.example',
    '\\\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/.//evil.example',
    '/projects/..//evil.example',
    '/%5Cevil.example\\',
    'javascript:alert(1)',
    'projects',
    ' /projects',
    '',
    undefined,
    null,
    ['/projects', '/members'],
  ])('replaces %j with the fallback', (value) => {
    expect(safePath(value)).toBe('/');
    expect(safePath(value, '/projects')).toBe('/projects');
  });

  it.each(['/login', '/login?next=/login', '/signup', '/session/refresh?next=/', '/api/health'])(
    'does not lead back to %s',
    (path) => expect(safePath(path)).toBe('/'),
  );
});

describe('withNext', () => {
  it('adds the path, unless it is the start page or not a path on this site', () => {
    expect(withNext('/login', '/members?a=1&b=2')).toBe('/login?next=%2Fmembers%3Fa%3D1%26b%3D2');
    expect(withNext('/login', '/')).toBe('/login');
    expect(withNext('/login', '//evil.example')).toBe('/login');
  });
});
