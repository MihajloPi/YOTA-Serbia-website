/** Cookie notice, the yota_prefs settings cookie, theme fallback. */
import { expect, test } from '@playwright/test';

// the default storage state already dismisses the notice; these tests start from a clean first visit
test.use({ storageState: { cookies: [], origins: [{ origin: 'http://localhost:3200', localStorage: [{ name: 'lang', value: 'en' }] }] } });

test('the cookie notice shows once, stays dismissed and the footer link reopens the explanation', async ({ page }) => {
  await page.goto('/');
  const notice = page.getByRole('region', { name: 'Cookie notice' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('only necessary cookies');
  await notice.getByRole('button', { name: 'OK' }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Cookie notice' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Cookies' }).click();
  const dlg = page.getByRole('dialog');
  for (const name of ['yota_sid', 'yota_lc', 'yota_td', 'yota_prefs']) await expect(dlg).toContainText(name);
  await expect(dlg).toContainText('365 days');
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
});

test('the notice is readable on a 360px phone and the first visit is Serbian', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto('/');
  const notice = page.getByRole('region', { name: 'Obaveštenje o kolačićima' });
  await expect(notice).toBeVisible();
  const box = (await notice.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  await expect(notice.getByRole('button', { name: 'Razumem' })).toBeVisible();
  await ctx.close();
});

test('settings are written to yota_prefs on change and restored on reload without a flash; junk cookies are ignored', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/');
  expect((await ctx.cookies()).some((c) => c.name === 'yota_prefs')).toBe(false); // nothing is written until the visitor changes something
  await page.locator('select.theme-select').selectOption('dark');
  await page.getByRole('button', { name: 'HU - Magyar' }).click();
  const c = (await ctx.cookies()).find((x) => x.name === 'yota_prefs')!;
  expect(c).toBeTruthy();
  expect(c.httpOnly).toBe(false);
  expect(c.sameSite).toBe('Lax');
  expect(JSON.parse(decodeURIComponent(c.value)).theme).toBe('dark');
  // restored on a new page; the attribute is set before first paint (the blocking script), so there is no flash
  const p2 = await ctx.newPage();
  await p2.addInitScript(() => { document.addEventListener('readystatechange', () => { (window as unknown as { early?: string }).early ??= document.documentElement.getAttribute('data-theme') ?? ''; }); });
  await p2.goto('/');
  expect(await p2.evaluate(() => (window as unknown as { early?: string }).early)).toBe('dark');
  await expect(p2.locator('html')).toHaveAttribute('data-theme', 'dark');
  await ctx.close();
  // oversized or invalid cookie is ignored (device theme, Serbian)
  const ctx2 = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await ctx2.addCookies([{ name: 'yota_prefs', value: encodeURIComponent(JSON.stringify({ theme: 'purple', lang: 'xx', pad: 'x'.repeat(900) })), url: 'http://localhost:3200' }]);
  const p3 = await ctx2.newPage();
  await p3.goto('/');
  await expect(p3.locator('html')).toHaveAttribute('lang', 'sr-Latn');
  await expect(p3.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);
  await ctx2.close();
});

test('the Local label shows the zone once with its UTC offset', async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: 'Asia/Tokyo', storageState: { cookies: [], origins: [{ origin: 'http://localhost:3200', localStorage: [{ name: 'lang', value: 'en' }, { name: 'cookieNoticeSeen', value: '1' }, { name: 'tzMode', value: 'local' }] }] } });
  const page = await ctx.newPage();
  await page.goto('/calendar');
  await expect(page.locator('.tl-corner')).toHaveText('UTC+9');
  const label = (await page.locator('button.tl-slot').first().getAttribute('aria-label'))!;
  expect(label).toContain('Asia/Tokyo, UTC+9');
  expect(label.split('Asia/Tokyo').length).toBe(2); // the zone is printed once
  await ctx.close();
});
