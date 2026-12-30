import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const api = resolve(import.meta.dirname, '../..');

/** Each lint() call starts ESLint with type information, which can take seconds on a busy machine. */
export const LINT_TIMEOUT = 60_000;

/** Lints `code` as if it were the content of `filePath`; returns the rule ids that fired. */
export function lint(filePath: string, code: string): (string | null)[] {
  const { stdout } = spawnSync(
    resolve(api, 'node_modules/.bin/eslint'),
    ['--stdin', '--stdin-filename', filePath, '--format', 'json'],
    { cwd: api, input: code, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } },
  );
  const [result] = JSON.parse(stdout) as { messages: { ruleId: string | null }[] }[];
  return (result?.messages ?? []).map((message) => message.ruleId);
}
