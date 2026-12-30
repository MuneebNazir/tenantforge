import { randomUUID } from 'node:crypto';
import { expect, it } from '@jest/globals';
import { requireEnv } from '../../src/config/env-file.js';
import { loadEnv } from '../../src/config/env.js';
import { SmtpMailer } from '../../src/mail/smtp-mailer.js';

it('delivers an email over SMTP to Mailpit', async () => {
  const mailpit = requireEnv('TEST_MAILPIT_URL');
  const to = `${randomUUID()}@example.test`;
  const search = `${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`;
  const mailer = new SmtpMailer(loadEnv());
  try {
    await mailer.send({ to, subject: 'Hello Søren', text: 'Plain text', html: '<p>HTML</p>' });
    const found = (await (await fetch(search)).json()) as { messages: { ID: string }[] };
    expect(found.messages).toHaveLength(1);
    const message = await fetch(`${mailpit}/api/v1/message/${found.messages[0]!.ID}`);
    expect(await message.json()).toMatchObject({
      From: { Name: 'TenantForge', Address: 'no-reply@tenantforge.test' },
      To: [{ Address: to }],
      Subject: 'Hello Søren',
      Text: expect.stringContaining('Plain text'),
      HTML: expect.stringContaining('<p>HTML</p>'),
    });
  } finally {
    mailer.onModuleDestroy();
    await fetch(search, { method: 'DELETE' });
  }
});
