import { ConsoleLogger } from '@nestjs/common';

const SECRET_HEADERS = ['authorization', 'cookie', 'set-cookie'];

/**
 * The logger of the running API. It masks the Authorization and Cookie headers, session cookies and
 * API keys in everything it prints: as properties of a logged object, and inside text and stacks.
 */
export class AppLogger extends ConsoleLogger {
  constructor() {
    // rawHeaders is an array of names and values, which cannot be masked by name.
    super({ redact: [...SECRET_HEADERS, 'cookies', 'rawHeaders'] });
  }

  protected override stringifyMessage(message: unknown, logLevel: 'log'): string {
    // Text is masked before it is coloured, so the colour codes around it stay intact.
    return typeof message === 'string'
      ? super.stringifyMessage(maskSecrets(message), logLevel)
      : maskSecrets(super.stringifyMessage(message, logLevel));
  }

  protected override printStackTrace(stack: string): void {
    super.printStackTrace(stack && maskSecrets(stack));
  }
}

const MASK = '[REDACTED]';

/** Masks secrets in text. An API key's 12-character prefix is not secret and stays readable. */
export function maskSecrets(text: string): string {
  return text
    .replace(
      /\b(authorization|(?:set-)?cookie)(["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi,
      `$1$2${MASK}`,
    )
    .replace(/\b(Bearer\s+)[^\s"',]+/gi, `$1${MASK}`)
    // A session cookie, with any cookies that follow it.
    .replace(/\btf_(?:access|refresh)=[^\s"',;]+(?:;\s*[^\s"',;]+)*/g, MASK)
    .replace(/\btf_live_[0-9A-Za-z]{5,}/g, `tf_live_${MASK}`);
}
