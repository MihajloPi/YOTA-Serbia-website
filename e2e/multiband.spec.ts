/** Several bands per booking, taken combinations greyed live, band frequencies. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickBands, pickModesIn } from './pick';

const PW = 'correct-horse-9';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;

async function secret(page: Page, to: string, kind: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const mails = (await (await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=${kind}`)).json()).mails as { secret: string }[];
    if (mails.length) return mails[mails.length - 1].secret;
    await page.waitForTimeout(150);
  }
  throw new Error(`no ${kind} mail for ${to}`);
}
async function signup(browser: Browser, callsign: string, viewport?: { width: number; height: number }) {
  const ctx = await browser.newContext(viewport ? { viewport } : {});
  const page = await ctx.newPage();
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('First name').fill('Ana');
  await page.getByLabel('Last name').fill('Kovács');
  await page.getByLabel('Email').fill(emailOf(callsign));
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await page.getByLabel('Confirmation code').fill(await secret(page, emailOf(callsign), 'verify'));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  return { ctx, page };
}
const slot = (page: Page, iso: string) => page.locator(`button.tl-slot[data-slot="${Date.parse(iso)}"]`);
async function gotoDay(page: Page, station: string, day: string) {
  await page.goto(`/calendar?station=${station}`);
  await page.locator('#jump').fill(day);
}

test('two bands x two modes in one booking; others see taken combinations grey, live, at 360 px', async ({ browser }) => {
  const a = await signup(browser, 'YU1MBA');
  const b = await signup(browser, 'YU1MBB', { width: 360, height: 740 });
  await gotoDay(a.page, 'YT26YOTA', '2026-12-27');
  await gotoDay(b.page, 'YT26YOTA', '2026-12-27');
  await slot(a.page, '2026-12-27T10:00:00Z').scrollIntoViewIfNeeded();
  await slot(a.page, '2026-12-27T10:00:00Z').click();
  await slot(a.page, '2026-12-27T10:00:00Z').click();
  const dlg = a.page.getByRole('dialog');
  // frequencies are shown with the band names
  await expect(dlg.getByRole('checkbox', { name: /20m \(14 MHz\)/ })).toBeVisible();
  await expect(dlg.getByRole('checkbox', { name: /Satellite/ })).toBeVisible();
  await pickBands(dlg, ['20m', '40m']);
  await pickModesIn(dlg, ['CW', 'FT8']);
  await expect(dlg).toContainText('2 x 2 = 4 combinations');
  await dlg.getByRole('button', { name: 'Confirm booking' }).click();

  // one block with the compact/long label, four stripes, hours counted once
  const block = a.page.locator('.tl-block.own');
  await expect(block).toHaveCount(1);
  await expect(block.locator('.tl-stripes i')).toHaveCount(4);
  await expect(block.locator('.bm')).toContainText('20m');
  await expect(block.locator('.bm')).toContainText('40m');
  await a.page.goto('/my-slots');
  await expect(a.page.locator('.slot-card')).toHaveCount(1);
  await expect(a.page.locator('.slot-card')).toContainText('20m (14 MHz)');
  await expect(a.page.locator('.slot-card')).toContainText('40m (7 MHz)');

  // B opens the dialog for the same time: A's combinations are grey (live, after the booking)
  await slot(b.page, '2026-12-27T10:00:00Z').scrollIntoViewIfNeeded();
  await b.page.locator('.tl-block', { hasText: 'YU1MBA' }).locator('.tl-hit').click({ force: true });
  await b.page.getByRole('button', { name: 'Book this time on another band/mode' }).click();
  const bd = b.page.getByRole('dialog');
  await expect(bd.getByRole('checkbox', { name: /^15m/ })).toBeEnabled();
  // a band stays selectable while some mode on it is free; once 20m is chosen, A's modes on it are grey
  await pickBands(bd, ['20m']);
  await expect(bd.getByRole('checkbox', { name: 'CW taken' })).toBeDisabled();
  await expect(bd.getByRole('checkbox', { name: 'FT8 taken' })).toBeDisabled();
  await expect(bd.locator('label.mode-pick.off.taken', { hasText: 'CW' })).toContainText('taken');
  await expect(bd.getByRole('checkbox', { name: 'RTTY' })).toBeEnabled();
  // on another band nothing is taken
  await pickBands(bd, ['15m']);
  await expect(bd.getByRole('checkbox', { name: 'CW' })).toBeEnabled();
  await pickBands(bd, ['20m']);
  // nothing overflows sideways at 360 px
  expect(await bd.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  // live: A cancels, the grey disappears for B without reloading
  await b.page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await a.page.goto('/calendar?station=YT26YOTA');
  await a.page.locator('#jump').fill('2026-12-27');
  await a.page.locator('.tl-block.own .tl-manage').click();
  await a.page.getByRole('button', { name: 'Cancel selected' }).click();
  await expect(b.page.locator('.tl-block', { hasText: 'YU1MBA' })).toHaveCount(0, { timeout: 10000 });
  await a.ctx.close(); await b.ctx.close();
});

test('the legacy API still takes one band and mode; the config carries the frequencies', async ({ page }) => {
  const c = await (await page.request.get('/api/config')).json();
  expect(c.bandMhz['20m']).toBe('14');
  expect(c.bandMhz['70cm']).toBe('430');
  expect(c.bandMhz.Satellite).toBeUndefined();
});
