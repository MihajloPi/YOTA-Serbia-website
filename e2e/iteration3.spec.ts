/** Click accuracy, details popover, admin tools, gallery, send log, themes, first-visit language and phone layouts. */
import { expect, test, type Browser, type Page } from '@playwright/test';

const PW = 'correct-horse-9';
const OWNER = 'owner@example.org';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
const FRESH = { cookies: [], origins: [] };

async function code(page: Page, to: string) {
  for (let i = 0; i < 30; i++) {
    const mails = (await (await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=verify`)).json()).mails as { secret: string }[];
    if (mails.length) return mails[mails.length - 1].secret;
    await page.waitForTimeout(200);
  }
  throw new Error(`no code for ${to}`);
}
async function signup(browser: Browser, callsign: string, viewport?: { width: number; height: number }) {
  const ctx = await browser.newContext(viewport ? { viewport } : {});
  const page = await ctx.newPage();
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  if (callsign !== 'admin') {
    await page.getByLabel('First name').fill('Ana');
    await page.getByLabel('Last name').fill('Kovács-Đurić');
    await page.getByLabel('Email').fill(emailOf(callsign));
  }
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await page.getByLabel('Confirmation code').fill(await code(page, callsign === 'admin' ? OWNER : emailOf(callsign)));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.locator('.nav button.linklike')).toHaveCount(1); // inside the closed menu on phones
  return { ctx, page };
}
const slot = (page: Page, iso: string) => page.locator(`button.tl-slot[data-slot="${Date.parse(iso)}"]`);
async function gotoDay(page: Page, day: string) {
  await page.goto('/calendar?station=YT26YOTA');
  await page.locator('#jump').fill(day);
}

test('a single click near a slot edge books exactly that half hour at several widths', async ({ browser }) => {
  const u = await signup(browser, 'YU1EDG');
  for (const [width, height] of [[360, 740], [600, 800], [900, 800], [1280, 800]]) {
    await u.page.setViewportSize({ width, height });
    await gotoDay(u.page, '2026-12-24');
    for (const edge of ['top', 'bottom'] as const) {
      const target = slot(u.page, '2026-12-24T12:00:00Z');
      await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const box = (await target.boundingBox())!;
      const y = edge === 'top' ? box.y + 2 : box.y + box.height - 2;
      await u.page.mouse.click(box.x + box.width / 2, y);
      await u.page.mouse.click(box.x + box.width / 2, y);
      await expect(u.page.getByRole('dialog'), `${width}px ${edge}`).toContainText('12:00-12:30 UTC');
      await u.page.getByRole('button', { name: 'Cancel', exact: true }).click();
    }
  }
  await u.ctx.close();
});

test('admin sets up, edits a booking and adds a note that everyone sees; uploads a QSL card', async ({ browser, page }) => {
  const op = await signup(browser, 'YU1OPR');
  await gotoDay(op.page, '2026-12-26');
  await slot(op.page, '2026-12-26T08:00:00Z').click();
  await slot(op.page, '2026-12-26T08:00:00Z').click();
  await op.page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(op.page.locator('.tl-block.own')).toHaveCount(1);

  const adm = await signup(browser, 'admin');
  await adm.page.goto('/admin');
  const row = adm.page.getByRole('row').filter({ hasText: '26 Dec' });
  await row.getByRole('button', { name: 'Edit' }).click();
  const dlg = adm.page.getByRole('dialog');
  await expect(dlg.getByLabel('Operator')).not.toHaveValue('');
  await dlg.getByLabel('Note').fill('Club station <b>day</b>');
  await dlg.getByRole('button', { name: 'Save' }).click();
  // live update in the operator's open calendar, rendered as text
  // a half-hour block only has room for the indicator: the text is in its details
  await expect(op.page.locator('.tl-block')).toHaveAttribute('aria-label', /Club station <b>day<\/b>/, { timeout: 10000 });
  await op.page.locator('.tl-block .tl-hit').click();
  await expect(op.page.getByRole('dialog')).toContainText('Club station <b>day</b>');
  await op.page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();

  await page.goto('/gallery');
  await expect(page.getByText('No QSL cards here yet')).toBeVisible();
  await adm.page.goto('/gallery');
  // a tiny real PNG, drawn by the browser
  const png = await adm.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 60; c.height = 40; c.getContext('2d')!.fillRect(0, 0, 30, 40); return c.toDataURL('image/png').split(',')[1]; });
  await adm.page.getByLabel('Image').setInputFiles({ name: 'card.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await adm.page.getByLabel('Sender callsign').fill('DL1ABC');
  await adm.page.getByRole('button', { name: 'Upload' }).click();
  await expect(adm.page.getByRole('img', { name: 'QSL card from DL1ABC' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /DL1ABC/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete card' })).toHaveCount(0);

  // an operator sends a log; the admin sees it
  await op.page.goto('/send-log');
  await expect(op.page.getByText('send your log within 48 hours')).toBeVisible();
  await expect(op.page.getByText('Missed deadlines in a row: 0 of 3')).toBeVisible();
  await op.page.getByLabel('Log file').setInputFiles({ name: 'dec.adi', mimeType: 'text/plain', buffer: Buffer.from('<EOH>\n<CALL:5>DL1AB <EOR>\n') });
  await op.page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(op.page.getByRole('status').filter({ hasText: 'Your log was sent' })).toBeVisible();
  await adm.page.goto('/admin');
  const logRow = adm.page.getByRole('row').filter({ hasText: 'YU1OPR' }).filter({ has: adm.page.getByRole('link', { name: 'Download' }) });
  await expect(logRow).toHaveCount(1);
  const download = adm.page.waitForEvent('download');
  await logRow.getByRole('link', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toBe('YU1OPR_YT26YOTA_dec.adi');
  await op.ctx.close(); await adm.ctx.close();
});

test('first visit is Serbian for an English browser; theme follows the device until chosen, and persists', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'en-US', colorScheme: 'light', storageState: FRESH });
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  await p.goto('/');
  const html = p.locator('html');
  await expect(html).toHaveAttribute('lang', 'sr-Latn');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(p.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f4f7fc');
  await p.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await p.getByLabel('Tema').selectOption('light');
  await p.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await p.getByLabel('Tema').selectOption('system');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await p.getByRole('button', { name: 'HU - Magyar' }).click();
  await p.reload();
  await expect(html).toHaveAttribute('lang', 'hu');
  expect(errors).toEqual([]);
  await ctx.close();
});

test('snow is hidden under reduced motion and thinned on phones', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 700 }, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  await p.goto('/');
  const visible = () => p.locator('.theme-snow .flake').evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).length);
  expect(await visible()).toBe(50);
  await p.setViewportSize({ width: 1280, height: 800 });
  expect(await visible()).toBe(120);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  expect(await visible()).toBe(0);
  await ctx.close();
});

test('no page scrolls sideways on a 360px phone in any language', async ({ browser }) => {
  const u = await signup(browser, 'YU1HUN', { width: 360, height: 740 });
  const check = async (lang: string, paths: string[]) => {
    await u.page.evaluate((l) => localStorage.setItem('lang', l), lang);
    for (const path of paths) {
      await u.page.goto(path);
      await u.page.waitForTimeout(250);
      expect(await u.page.evaluate(() => document.documentElement.scrollWidth), `${lang} ${path}`).toBeLessThanOrEqual(360);
    }
  };
  for (const lang of ['hu', 'sr-Latn', 'en']) await check(lang, ['/', '/calendar', '/gallery', '/send-log', '/my-slots']);
  await u.page.locator('.nav button.linklike').evaluate((el: HTMLElement) => el.click());
  for (const lang of ['hu', 'sr-Latn', 'en']) await check(lang, ['/login', '/login?register=1']);
  await u.ctx.close();
});
