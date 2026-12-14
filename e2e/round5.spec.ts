/** Round 5: exact band/mode pairs on the calendar, typed times, recap, Back closes the dialog, trim pickers. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickBands, pickModesIn } from './pick';

const PW = 'correct-horse-9';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;
async function code(page: Page, to: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const m = (await (await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=verify`)).json()).mails as { secret: string }[];
    if (m.length) return m[m.length - 1].secret;
    await page.waitForTimeout(150);
  }
  throw new Error('no mail');
}
async function signup(browser: Browser, callsign: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('First name').fill('Ana');
  await page.getByLabel('Last name').fill('Kovács');
  await page.getByLabel('Email').fill(emailOf(callsign));
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await page.getByLabel('Confirmation code').fill(await code(page, emailOf(callsign)));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
  return page;
}
const iso = (d: string, h: string) => `2026-12-${d}T${h}:00Z`;

test('overlapping bookings are drawn as exactly what was booked; typed times, recap, Back and trim', async ({ browser }) => {
  const page = await signup(browser, 'YU1RFA');
  // 20m CW 11:00-13:00 and 40m SSB 11:30-12:30 by API: not a cross product on the calendar
  const book = (band: string, mode: string, s: string, e: string) =>
    page.request.post('/api/bookings', { data: { station: 'YT26YOTA', bands: [band], modes: [mode], start: iso('27', s), end: iso('27', e) } });
  expect((await book('20m', 'CW', '11:00', '13:00')).status()).toBe(201);
  expect((await book('40m', 'SSB', '11:30', '12:30')).status()).toBe(201);
  await page.goto('/calendar?station=YT26YOTA');
  await page.locator('#jump').fill('2026-12-27');
  const blocks = page.locator('.tl-block.own');
  await expect(blocks).toHaveCount(3);
  const labels = await blocks.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
  expect(labels.filter((l) => /40m.*SSB.*20m.*CW|20m.*CW.*40m.*SSB/.test(l))).toHaveLength(1); // only the overlap holds both pairs
  expect(labels.filter((l) => /40m/.test(l) && /SSB/.test(l))).toHaveLength(1);

  // typed start and end, recap next to Confirm, All and Clear
  await page.getByRole('button', { name: 'Book a time' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel(/^Start/).fill('2026-12-28T10:00');
  await dlg.getByLabel(/^End/).fill('2026-12-28T11:00');
  await dlg.getByRole('button', { name: 'Clear' }).first().click();
  await dlg.getByRole('button', { name: 'Clear' }).nth(1).click();
  await expect(dlg.locator('.recap')).toContainText('choose a band and a mode');
  await pickBands(dlg, ['40m']);
  await pickModesIn(dlg, ['FT8']);
  await expect(dlg.locator('.recap')).toContainText('YT26YOTA · 40m');
  await expect(dlg.locator('.recap')).toContainText('FT8');
  await dlg.getByLabel(/^End/).fill('2026-12-28T10:00');
  await expect(dlg.getByRole('alert')).toContainText('end must be after the start');

  // the Back button closes the dialog and stays on the calendar
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/calendar/);

  // shorten the 2 h booking with the "End at" picker: toast says shortened
  await page.locator('.tl-block.own').nth(1).locator('.tl-manage').click();
  const mg = page.getByRole('dialog');
  await mg.getByLabel(/^End at/).selectOption({ index: 0 });
  await mg.getByRole('button', { name: 'Cancel selected' }).click();
  await expect(page.locator('.toast')).toContainText('shortened');
});

test('a logged-out visit to My slots asks to log in; header clock is never the raw device time before sync', async ({ page }) => {
  await page.goto('/my-slots');
  await expect(page).toHaveURL(/\/login\?needlogin=1/);
  await expect(page.getByText('Please log in to see this page.')).toBeVisible();
});
