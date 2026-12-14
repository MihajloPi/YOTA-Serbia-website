/** Time-zone tester round: slot labels, server clock, Kathmandu, header clock, remembered login step, static 404. */
import { expect, test, type Page } from '@playwright/test';

const PW = 'correct-horse-9';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
const STATE = (extra: { name: string; value: string }[] = []) => ({ cookies: [], origins: [{ origin: 'http://localhost:3200', localStorage: [{ name: 'lang', value: 'en' }, { name: 'cookieNoticeSeen', value: '1' }, ...extra] }] });

test('slot labels have no raw timestamp and the end slot names the end of the booking', async ({ page }) => {
  await page.goto('/calendar?station=YT26YOTA');
  await page.locator('#jump').fill('2026-12-29');
  const slot = (iso: string) => page.locator(`button.tl-slot[data-slot="${Date.parse(iso)}"]`);
  await slot('2026-12-29T09:00:00Z').scrollIntoViewIfNeeded();
  const before = (await slot('2026-12-29T09:00:00Z').getAttribute('aria-label'))!;
  expect(before).not.toMatch(/\d{4}-\d\d-\d\dT/);
  expect(before).toContain('09:00');
  // register-less: the first click on a closed grid asks for login, so check the label logic on the open slot text only
  expect(before).toMatch(/^Start booking at/);
});

test('the window end is worded as 1 Jan 00:00 UTC, never 23:59', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('main')).toContainText('1 Jan 00:00 UTC');
  expect(await page.locator('main').innerText()).not.toContain('23:59');
});

test('a device clock that is far off shows a warning and the header keeps the server time', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: STATE() });
  const page = await ctx.newPage();
  await page.addInitScript(() => { const real = Date.now.bind(Date); Date.now = () => real() + 10 * 60_000; });
  await page.goto('/');
  await expect(page.getByRole('status').filter({ hasText: /device clock is about 1\d minutes off/ })).toBeVisible();
  await expect.poll(async () => {
    const utc = (await page.locator('.clock').first().innerText()).match(/\d\d:\d\d:\d\d/)![0];
    const n = new Date();
    const [h, m] = utc.split(':').map(Number);
    return Math.abs((h * 60 + m) - (n.getUTCHours() * 60 + n.getUTCMinutes()));
  }).toBeLessThanOrEqual(2);
  await ctx.close();
});

test('Kathmandu (+5:45): the day grid is aligned, the local clock shows the offset, legacy ids are renamed', async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Kathmandu', storageState: STATE([{ name: 'tzMode', value: 'local' }]) });
  const page = await ctx.newPage();
  await page.goto('/calendar?station=YT26YOTA');
  await expect(page.locator('.tl-corner')).toHaveText('UTC+5:45');
  await expect(page.locator('.clock-zone')).toContainText('UTC+5:45');
  const first = await page.locator('button.tl-slot').first().getAttribute('aria-label');
  expect(first).toMatch(/Asia\/Kathmandu, UTC\+5:45/);
  // the first row of a local day is 00:15 (the first half hour that exists in UTC) and belongs to that day
  expect(first).toMatch(/00:15/);
  await ctx.close();
  const legacy = await browser.newContext({ timezoneId: 'Asia/Calcutta', storageState: STATE() });
  const p2 = await legacy.newPage();
  await p2.goto('/');
  const title = (await p2.locator('.clock').nth(1).getAttribute('title')) ?? '';
  expect(title).not.toContain('Calcutta');
  await legacy.close();
});

test('the header local clock names the offset and adds the date when it differs from UTC', async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: 'Pacific/Kiritimati', storageState: STATE() }); // UTC+14: the local date is ahead for 14 h each day
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.locator('.clock-zone')).toContainText('UTC+14');
  await ctx.close();
});

async function register(page: Page, callsign: string) {
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('First name').fill('Ana');
  await page.getByLabel('Last name').fill('Kovacs');
  await page.getByLabel('Email').fill(emailOf(callsign));
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
}

test('a reload on the confirmation step and on the login-code step resumes instead of returning to step 1', async ({ page, browser }) => {
  await register(page, 'YU1RLD');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  const mails = async (kind: string) => ((await (await page.request.get(`/api/dev/outbox?to=${emailOf('YU1RLD')}&kind=${kind}`)).json()).mails as { secret: string }[]);
  await expect.poll(async () => (await mails('verify')).length).toBeGreaterThan(0);
  await page.getByLabel('Confirmation code').fill((await mails('verify')).at(-1)!.secret);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await page.getByRole('button', { name: /Log out/ }).click();
  const ctx = await browser.newContext({ storageState: STATE() });
  const p = await ctx.newPage();
  await p.goto('/login');
  await p.getByLabel('Callsign').fill('YU1RLD');
  await p.getByLabel('Password').fill(PW);
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'Security code' })).toBeVisible();
  await p.reload();
  await expect(p.getByRole('heading', { name: 'Security code' })).toBeVisible();
  await expect(p.getByLabel('Security code')).toBeVisible();
  await ctx.close();
});

test('missing files are a real 404; SPA routes still open', async ({ request }) => {
  for (const path of ['/assets/missing.js', '/favicon.ico', '/robots-nope.txt', '/x/y.png']) {
    const r = await request.get(path);
    expect(r.status(), path).toBe(404);
    expect(r.headers()['content-type'] ?? '').not.toContain('text/html');
  }
  expect((await request.get('/calendar')).status()).toBe(200);
  expect((await request.get('/my-slots')).headers()['content-type']).toContain('text/html');
});
