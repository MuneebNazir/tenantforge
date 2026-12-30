import { type APIRequestContext, expect } from '@playwright/test';
import { MAILPIT_URL } from './env';

/** The invitation links in the emails to an address, newest first, once there are `count` of them. */
export async function invitationLinks(
  request: APIRequestContext,
  to: string,
  count = 1,
): Promise<string[]> {
  let ids: string[] = [];
  await expect(async () => {
    const response = await request.get(`${MAILPIT_URL}/api/v1/search`, {
      params: { query: `to:"${to}"` },
    });
    const { messages } = (await response.json()) as { messages: { ID: string }[] };
    ids = messages.map(({ ID }) => ID);
    expect(ids).toHaveLength(count);
  }).toPass({ timeout: 5000 });

  return Promise.all(
    ids.map(async (id) => {
      const response = await request.get(`${MAILPIT_URL}/api/v1/message/${id}`);
      const { Text } = (await response.json()) as { Text: string };
      const link = /https?:\/\/\S+\/invite\/[\w-]+/.exec(Text)?.[0];
      expect(link, 'a link in the email').toBeDefined();
      return link!;
    }),
  );
}
