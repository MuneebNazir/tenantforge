import { expect, type Page, type Request, test } from '@playwright/test';
import { createApiKey, SEED_PASSWORD, signUpWithWorkspace } from './support/api';
import { expectAccessible } from './support/accessibility';
import { DEVICES } from './support/devices';

const PING = '**/api/v1/ping';

const counter = (page: Page, label: string) =>
  page.locator('dl > div').filter({ hasText: label }).locator('dd');
const start = (page: Page) => page.getByRole('button', { name: 'Start' });
const stop = (page: Page) => page.getByRole('button', { name: 'Stop' });
const keyField = (page: Page) => page.getByRole('textbox', { name: 'API key' });

/** Every request to the ping route from now on. */
function watchPings(page: Page): Request[] {
  const pings: Request[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/api/v1/ping')) {
      pings.push(request);
    }
  });
  return pings;
}

test('2c: a burst of 30 on the FREE plan gets 20 successes and 10 blocked', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill('owner@globex.test');
  await page.getByLabel('Password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('link', { name: 'API keys' }).click();
  await page.getByRole('button', { name: 'Create API key' }).click();
  await page.getByLabel('Name').fill('Playground');
  await page.getByRole('button', { name: 'Create key' }).click();
  const key = await page.getByLabel('API key', { exact: true }).innerText();
  await page.getByRole('button', { name: 'Done' }).click();

  await page.getByRole('link', { name: 'Playground' }).click();
  await expect(page.getByText('20 requests per 60 seconds')).toBeVisible();
  await expect(page.getByText('Nothing sent yet')).toBeVisible();
  await expectAccessible(page);
  await keyField(page).fill(key);
  await expect(page.getByLabel('Number of requests')).toHaveValue('30');
  await expect(page.getByLabel('Burst')).toBeChecked();
  const pings = watchPings(page);
  await start(page).click();

  await expect(page.getByRole('status')).toHaveText(
    'Finished: 30 sent, 20 allowed, 10 blocked.',
  );
  await expect(counter(page, 'Allowed (200)')).toHaveText('20');
  await expect(counter(page, 'Blocked (429)')).toHaveText('10');
  await expect(counter(page, 'Other')).toHaveText('0');
  await expect(page.getByRole('meter', { name: 'Quota left' })).toHaveAttribute(
    'aria-valuetext',
    '0 of 20',
  );
  await expect(page.getByRole('timer')).toHaveText(/A place comes free in \d+ s/);
  const log = page.getByRole('region', { name: 'Answers' });
  await expect(log.getByRole('row').filter({ hasText: '200 Allowed' })).toHaveCount(20);
  await expect(log.getByRole('row').filter({ hasText: /429 Blocked\s*0\s*\d+ s/ })).toHaveCount(10);
  await expectAccessible(page);
  await page.setViewportSize(DEVICES.phone);
  await expectAccessible(page);

  // The key went out in the header and nowhere else, and without the session.
  expect(pings).toHaveLength(30);
  const headers = await pings[0]!.allHeaders();
  expect(headers.authorization).toBe(`Bearer ${key}`);
  expect(headers.cookie).toBeUndefined();
  const stored = await page.evaluate(() =>
    [JSON.stringify(localStorage), JSON.stringify(sessionStorage), location.href].join('\n'),
  );
  expect(stored).not.toContain(key);
  await page.reload();
  await expect(keyField(page)).toHaveValue('');
});

test('stop cancels requests in progress, and so does leaving the page', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  // These never get an answer.
  await page.route(PING, () => undefined);
  const pings = watchPings(page);
  let cancelled = 0;
  page.on('requestfailed', (request) => {
    cancelled += request.failure()?.errorText === 'net::ERR_ABORTED' ? 1 : 0;
  });
  await page.goto('/playground');
  await keyField(page).fill('tf_live_not-a-real-key');
  await page.getByLabel('Number of requests').fill('200');
  await page.getByLabel('Paced').check();
  await page.getByLabel('Requests per second').fill('50');
  await start(page).click();
  await expect.poll(() => pings.length).toBeGreaterThan(3);
  // Start moves the focus to Stop, where it stays.
  await expect(stop(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(stop(page)).toBeFocused();
  await expect(stop(page)).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('had no answer yet and were cancelled');
  const sent = pings.length;
  await expect.poll(() => cancelled).toBe(sent);
  await page.waitForTimeout(200);
  expect(pings).toHaveLength(sent);
  await expect(start(page)).toBeEnabled();

  await start(page).click();
  await expect.poll(() => pings.length).toBeGreaterThan(sent + 3);
  await page.getByRole('link', { name: 'Projects' }).click();
  await expect(page).toHaveURL('/projects');
  await expect.poll(() => cancelled).toBe(pings.length);
  const total = pings.length;
  await page.waitForTimeout(200);
  expect(pings).toHaveLength(total);
});

test('waits for Retry-After and then sends the rest', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  let count = 0;
  const times: number[] = [];
  // A limiter with 3 places that all come free after 2 seconds.
  await page.route(PING, (route) => {
    times.push(Date.now());
    const allowed = ++count <= 3 || count > 5;
    return route.fulfill({
      status: allowed ? 200 : 429,
      headers: {
        'X-RateLimit-Limit': '3',
        'X-RateLimit-Remaining': allowed ? String(count > 5 ? 2 : 3 - count) : '0',
        ...(!allowed && { 'Retry-After': '2' }),
      },
      body: '{}',
    });
  });
  await page.goto('/playground');
  await keyField(page).fill('tf_live_not-a-real-key');
  await page.getByLabel('Number of requests').fill('5');
  await page.getByRole('switch', { name: /Wait and retry/ }).check();
  await start(page).click();
  await expect(page.getByRole('status')).toHaveText(
    'Waiting for Retry-After, then sending 2 more.',
  );
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('Finished: 7 sent, 5 allowed, 2 blocked.');
  expect(times[5]! - times[4]!).toBeGreaterThanOrEqual(1900);
});

test('says so when the numbers are not about the rate limit', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  await page.goto('/playground');
  await page.getByLabel('Number of requests').fill('201');
  await start(page).click();
  await expect(keyField(page)).toBeFocused();
  await expect(keyField(page)).toHaveAccessibleDescription(/Fill this in/);
  await expect(page.getByText('Use 200 or less.')).toBeVisible();
  await page.getByLabel('Number of requests').fill('');
  await start(page).click();
  await expect(page.getByText('Use 1 or more.')).toBeVisible();
  await page.getByLabel('Number of requests').fill('3');

  await test.step('a key the API does not accept', async () => {
    await keyField(page).fill('wrong');
    await start(page).click();
    await expect(page.getByRole('status')).toHaveText(
      'Stopped: the API does not accept this key.',
    );
    await expect(page.getByText('unknown, revoked or expired')).toBeVisible();
    await expectAccessible(page);
    // The user is still signed in.
    await expect(page).toHaveURL('/playground');
  });
  await test.step('no answer', async () => {
    await page.route(PING, (route) => route.abort('connectionrefused'));
    await start(page).click();
    await expect(page.getByText('3 requests got no answer')).toBeVisible();
    await expect(counter(page, 'Other')).toHaveText('3');
    await page.unroute(PING);
  });
  await test.step('Redis is down', async () => {
    // What the API sends then: 200 with the whole limit left.
    await page.route(PING, (route) =>
      route.fulfill({
        headers: { 'X-RateLimit-Limit': '20', 'X-RateLimit-Remaining': '20' },
        body: '{}',
      }),
    );
    await start(page).click();
    await expect(page.getByText('3 of the allowed requests were not counted')).toBeVisible();
    await page.unroute(PING);
  });
});

test('a paced run keeps its pace against the real API', async ({ page }) => {
  await signUpWithWorkspace(page.request);
  const { key } = await createApiKey(page.request);
  await page.goto('/playground');
  await keyField(page).fill(key);
  await page.getByLabel('Number of requests').fill('5');
  await page.getByLabel('Paced').check();
  await page.getByLabel('Requests per second').fill('5');
  const started = Date.now();
  await start(page).click();
  await expect(page.getByRole('status')).toHaveText('Finished: 5 sent, 5 allowed, 0 blocked.');
  expect(Date.now() - started).toBeGreaterThanOrEqual(780);
  await expect(page.getByRole('meter')).toHaveAttribute('aria-valuetext', '15 of 20');
});
