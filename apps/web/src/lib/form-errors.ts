import type { z } from 'zod';

/** One message per field, under the name of the field. */
export function fieldErrors(issues: readonly z.core.$ZodIssue[]): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of issues) {
    errors[String(issue.path[0] ?? '')] ??= describe(issue);
  }
  return errors;
}

/** Zod's own messages are written for developers. Those from our schemas are kept. */
function describe(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'too_small':
      if (issue.origin === 'array') {
        return 'Choose at least one.';
      }
      if (issue.origin !== 'string') {
        return `Use ${Number(issue.minimum)} or more.`;
      }
      return Number(issue.minimum) <= 1
        ? 'Fill this in.'
        : `Use at least ${Number(issue.minimum)} characters.`;
    case 'too_big':
      return issue.origin === 'string'
        ? `Use at most ${Number(issue.maximum)} characters.`
        : `Use ${Number(issue.maximum)} or less.`;
    case 'invalid_format':
      return issue.format === 'email' ? 'Enter an email address, such as ann@example.com.' : `${issue.message}.`;
    case 'invalid_type':
      return issue.message.startsWith('Invalid input') ? 'Fill this in.' : `${issue.message}.`;
    default:
      return `${issue.message}.`;
  }
}
