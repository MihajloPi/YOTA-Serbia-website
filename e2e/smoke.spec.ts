import { expect, test, type Browser, type Page } from '@playwright/test';

async function signup(browser: Browser, callsign: string, opts: { timezoneId?: string } = {}) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Create account', exact: true }).first().click();
  await expect(page).toHaveURL(/\/calendar/);
  return { ctx, page };
}

async function gotoDay(page: Page, station: string, day: string) {
  await page.goto(`/calendar?station=${station}`);
  await page.locator('#jump').fill(day);
}
const slot = (page: Page, iso: string) => page.locator(`button.tl-slot[aria-label$="${iso}"]`);

async function bookRange(page: Page, from: string, to: string, band = '20m', mode = 'SSB') {
  await slot(page, from).click();
  await slot(page, to).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  await dlg.getByLabel('Band').selectOption(band);
  await dlg.getByLabel('Mode').selectOption(mode);
  await dlg.getByRole('button', { name: 'Confirm booking' }).click();
}

test('landing page lists both callsigns', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'YT26YOTA' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'YU26YOTA' })).toBeVisible();
});

test('booking appears live in a second browser, conflicts are rejected, cancel is live', async ({ browser }) => {
  const a = await signup(browser, 'YU1AAA');
  const b = await signup(browser, 'YU1BBB');
  await gotoDay(a.page, 'YT26YOTA', '2026-12-20');
  await gotoDay(b.page, 'YT26YOTA', '2026-12-20');
  await expect(b.page.locator('.tl-block')).toHaveCount(0);

  await bookRange(a.page, '2026-12-20T10:00:00Z', '2026-12-20T10:30:00Z');
  await expect(a.page.locator('.tl-block.own')).toHaveCount(1);
  // live update in the other browser, no reload
  await expect(b.page.locator('.tl-block', { hasText: 'YU1AAA' })).toHaveCount(1, { timeout: 10000 });

  // same band+mode conflicts
  await bookRange(b.page, '2026-12-20T10:00:00Z', '2026-12-20T10:00:00Z');
  await expect(b.page.getByRole('alert')).toContainText('already booked');
  await b.page.getByRole('button', { name: 'Cancel' }).click();

  // a different mode at the same time is fine
  await bookRange(b.page, '2026-12-20T10:00:00Z', '2026-12-20T10:00:00Z', '20m', 'CW');
  await expect(b.page.locator('.tl-block.own')).toHaveCount(1);

  // cancel is live
  await a.page.locator('.tl-block.own').click();
  await a.page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(b.page.locator('.tl-block', { hasText: 'YU1AAA' })).toHaveCount(0, { timeout: 10000 });

  // ICS feed
  const ics = await a.page.request.get('/api/calendar/YT26YOTA.ics');
  expect(ics.headers()['content-type']).toContain('text/calendar');
  const body = await ics.text();
  expect(body).toContain('DTSTART:20261220T100000Z');
  expect(body).toContain('YU1BBB');
  await a.ctx.close(); await b.ctx.close();
});

test('UTC / Local toggle shifts displayed times but not the booked UTC slot', async ({ browser }) => {
  const t = await signup(browser, 'JA1TKY', { timezoneId: 'Asia/Tokyo' });
  await gotoDay(t.page, 'YU26YOTA', '2026-12-22');
  await expect(t.page.locator('.tl-gutter span').first()).toHaveText('00:00');
  await t.page.getByRole('button', { name: 'Local', exact: true }).click();
  await t.page.locator('#jump').fill('2026-12-22');
  await slot(t.page, '2026-12-22T01:00:00Z').click();
  await slot(t.page, '2026-12-22T01:00:00Z').click();
  const dlg = t.page.getByRole('dialog');
  await expect(dlg).toContainText('01:00 - 01:30 UTC');
  await expect(dlg).toContainText('10:00 - 10:30 (Asia/Tokyo)');
  await t.ctx.close();
});

test('admin sees users; anonymous cannot', async ({ browser, request }) => {
  const adm = await signup(browser, 'YU1ADM');
  await adm.page.goto('/admin');
  await expect(adm.page.getByRole('heading', { name: /Users/ })).toBeVisible();
  await expect(adm.page.getByRole('cell', { name: 'YU1AAA' })).toBeVisible();
  const u = await request.get('/api/admin/users');
  expect(u.status()).toBe(401);
  await adm.ctx.close();
});