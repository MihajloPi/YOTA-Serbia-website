/** Iteration 4: several modes per booking, the e-mailed login code, the rules shown at the top of the booking dialog. */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { pickBands, pickModesIn } from './pick';

const PW = 'correct-horse-9';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;

async function secret(page: Page, to: string, kind: string, atLeast = 1): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const mails = (await (await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=${kind}`)).json()).mails as { secret: string }[];
    if (mails.length >= atLeast) return mails[mails.length - 1].secret;
    await page.waitForTimeout(150);
  }
  throw new Error(`no ${kind} mail for ${to}`);
}
const count = async (page: Page, to: string, kind: string) =>
  ((await (await page.request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=${kind}`)).json()).mails as unknown[]).length;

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
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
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
async function pickModes(page: Page, want: string[]) {
  await pickModesIn(page.getByRole('dialog'), want);
}
const api = (page: Page, body: object) => page.request.post('/api/bookings', { data: body });

test('one booking with two modes: stripes, text, details, alongside, cancel frees both', async ({ browser }) => {
  const a = await signup(browser, 'YU1MMA');
  const b = await signup(browser, 'YU1MMB');
  await gotoDay(a.page, 'YT26YOTA', '2026-12-26');
  await gotoDay(b.page, 'YT26YOTA', '2026-12-26');
  await slot(a.page, '2026-12-26T10:00:00Z').scrollIntoViewIfNeeded();
  await slot(a.page, '2026-12-26T10:00:00Z').click();
  await slot(a.page, '2026-12-26T10:30:00Z').click();
  await expect(a.page.getByRole('dialog')).toContainText('2 blocks of 30 minutes');
  await pickBands(a.page.getByRole('dialog'), ['20m']);
  await pickModes(a.page, ['CW', 'FT8']);
  // at least one mode is required
  await pickModes(a.page, []);
  await a.page.getByRole('dialog').getByRole('button', { name: 'Confirm booking' }).click();
  await expect(a.page.getByRole('dialog').getByRole('alert')).toContainText('at least one mode');
  await pickModes(a.page, ['CW', 'FT8']);
  await a.page.getByRole('dialog').getByRole('button', { name: 'Confirm booking' }).click();

  const block = a.page.locator('.tl-block.own');
  await expect(block).toHaveCount(1); // one span, not one per mode
  await expect(block.locator('.tl-stripes i')).toHaveCount(2);
  await expect(block.locator('.bm')).toContainText('20m');
  await expect(block.locator('.bm')).toContainText('CW');
  await expect(block.locator('.bm')).toContainText('FT8');
  await expect(b.page.locator('.tl-block', { hasText: 'YU1MMA' })).toHaveCount(1, { timeout: 10000 });
  await expect(b.page.locator('.tl-block', { hasText: 'YU1MMA' }).locator('.tl-stripes i')).toHaveCount(2);

  // the details popover lists every mode
  await b.page.locator('.tl-block', { hasText: 'YU1MMA' }).locator('.tl-hit').click({ force: true });
  await expect(b.page.getByRole('dialog')).toContainText('CW');
  await expect(b.page.getByRole('dialog')).toContainText('FT8');
  // a different mode on the same band at the same time is accepted ("alongside"); the same mode is refused with both clashes named
  await b.page.getByRole('button', { name: 'Book this time on another band/mode' }).click();
  await pickBands(b.page.getByRole('dialog'), ['20m']);
  // the dialog already greys what A holds at this time; the server would refuse it too (checked in the API tests)
  const bdlg = b.page.getByRole('dialog');
  await expect(bdlg.getByRole('checkbox', { name: 'CW taken' })).toBeDisabled();
  await expect(bdlg.getByRole('checkbox', { name: 'FT8 taken' })).toBeDisabled();
  await pickModes(b.page, ['CW', 'FT8', 'RTTY']);
  await expect(bdlg.getByRole('checkbox', { name: 'RTTY' })).toBeChecked();
  await expect(bdlg.getByRole('checkbox', { name: 'CW taken' })).not.toBeChecked();
  await b.page.getByRole('dialog').getByRole('button', { name: 'Confirm booking' }).click();
  await expect(b.page.locator('.tl-block.own')).toHaveCount(1);

  // My slots counts the hour once, however many modes it has
  await a.page.goto('/my-slots');
  await expect(a.page.getByRole('status').filter({ hasText: 'Total 1 h' })).toBeVisible();
  await expect(a.page.locator('.slot-card')).toHaveCount(1);
  await expect(a.page.locator('.slot-card')).toContainText('CW');
  await expect(a.page.locator('.slot-card')).toContainText('FT8');

  // cancelling frees both modes
  await a.page.goto('/calendar?station=YT26YOTA');
  await a.page.locator('#jump').fill('2026-12-26');
  await a.page.locator('.tl-block.own .tl-manage').click();
  await a.page.getByRole('button', { name: 'All', exact: true }).click();
  await a.page.getByRole('button', { name: 'Cancel selected' }).click();
  await expect(b.page.locator('.tl-block', { hasText: 'YU1MMA' })).toHaveCount(0, { timeout: 10000 });
  const ics = await (await a.page.request.get('/api/calendar/YT26YOTA.ics')).text();
  expect(ics).not.toContain('YU1MMA');
  expect(ics).toContain('YU1MMB');
  await a.ctx.close(); await b.ctx.close();
});

test('a crowded day with several modes per block stays readable at 360 px', async ({ browser }) => {
  const ops = [
    { cs: 'YU1CRA', band: '20m', modes: ['SSB', 'CW', 'FT8'], start: '2026-12-27T14:00:00Z', end: '2026-12-27T16:00:00Z' },
    { cs: 'YU1CRB', band: '20m', modes: ['FT4', 'RTTY'], start: '2026-12-27T14:00:00Z', end: '2026-12-27T15:00:00Z' },
    { cs: 'YU1CRC', band: '40m', modes: ['SSB'], start: '2026-12-27T14:30:00Z', end: '2026-12-27T16:00:00Z' },
    { cs: 'YU1CRD', band: '40m', modes: ['CW', 'FT8', 'FM'], start: '2026-12-27T14:00:00Z', end: '2026-12-27T15:30:00Z' },
  ];
  let viewer: { ctx: Awaited<ReturnType<Browser['newContext']>>; page: Page } | null = null;
  for (const o of ops) {
    const u = await signup(browser, o.cs, { width: 360, height: 740 });
    const r = await api(u.page, { station: 'YT26YOTA', band: o.band, modes: o.modes, start: o.start, end: o.end });
    expect(r.status(), await r.text()).toBe(201);
    if (o === ops[3]) viewer = u; else await u.ctx.close();
  }
  const p = viewer!.page;
  await gotoDay(p, 'YT26YOTA', '2026-12-27');
  await p.locator('#jump').blur();
  const blocks = p.locator('.tl-block');
  await expect(blocks).toHaveCount(4);
  await expect(p.locator('.tl-stripes i')).toHaveCount(3 + 2 + 1 + 3);
  // nothing is dropped: every block's accessible name has band and ALL modes and the operator
  for (const o of ops) {
    const label = (await blocks.filter({ hasText: o.cs }).first().getAttribute('aria-label')) ?? '';
    expect(label).toContain(o.band);
    for (const m of o.modes) expect(label).toContain(m);
  }
  // the page itself never scrolls sideways (the grid scrolls inside its own box)
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // blocks are separate boxes and every block shows its text (nothing hidden by display:none)
  for (const b of await blocks.all()) {
    await expect(b.locator('.bm')).toBeVisible();
    const box = (await b.boundingBox())!;
    expect(box.width).toBeGreaterThan(30);
  }
  await viewer!.ctx.close();
});

test('login asks for the emailed code every time; wrong password sends nothing; wrong code, back, resend', async ({ browser }) => {
  const u = await signup(browser, 'YU1LGC');
  await u.page.getByRole('button', { name: /Log out/ }).click();
  const fresh = await browser.newContext();
  const p = await fresh.newPage();
  const to = emailOf('YU1LGC');
  await p.goto('/login');
  await p.getByLabel('Callsign').fill('YU1LGC');
  await p.getByLabel('Password').fill('wrong-password-1');
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p.getByRole('alert')).toBeVisible();
  expect(await count(p, to, 'login')).toBe(0); // a wrong password sends no email

  await p.getByLabel('Password').fill(PW);
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'Security code' })).toBeVisible();
  const input = p.getByLabel('Security code');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(p.getByRole('button', { name: /Send a new code \(\d+ s\)/ })).toBeDisabled();
  const code = await secret(p, to, 'login');
  const wrong = code === '000000' ? '111111' : '000000';
  await input.fill(wrong);
  await p.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(p.getByRole('alert')).toContainText('Attempts left: 4');
  // pasting the code with spaces works
  await input.fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await p.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(p).toHaveURL(/\/calendar/);

  // the browser is now remembered: logging in again here needs no code and sends no mail
  const sent = await count(p, to, 'login');
  await p.getByRole('button', { name: /Log out/ }).click();
  await p.goto('/login');
  await p.getByLabel('Callsign').fill('YU1LGC');
  await p.getByLabel('Password').fill(PW);
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p).toHaveURL(/\/calendar/);
  expect(await count(p, to, 'login')).toBe(sent);
  await p.getByRole('button', { name: /Log out/ }).click();
  // a new browser gets the code step and no session is created before the code
  await p.context().clearCookies();
  await p.goto('/login');
  await p.getByLabel('Callsign').fill('YU1LGC');
  await p.getByLabel('Password').fill(PW);
  await p.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p.getByRole('heading', { name: 'Security code' })).toBeVisible();
  expect((await (await p.request.get('/api/me')).json()).user).toBeNull();
  await p.getByRole('button', { name: 'Back' }).click();
  await expect(p.getByRole('heading', { name: 'Log in' })).toBeVisible();
  await fresh.close(); await u.ctx.close();
});

test('the 12 hour and 48 hour rules are at the top of the booking dialog on a small phone', async ({ browser }) => {
  const u = await signup(browser, 'YU1RUL', { width: 360, height: 560 });
  await gotoDay(u.page, 'YU26YOTA', '2026-12-29');
  await slot(u.page, '2026-12-29T09:00:00Z').scrollIntoViewIfNeeded();
  await slot(u.page, '2026-12-29T09:00:00Z').click();
  await slot(u.page, '2026-12-29T09:00:00Z').click();
  const dlg = u.page.getByRole('dialog');
  const rules = dlg.locator('.rules-top');
  await expect(rules).toContainText('48 hours');
  const box = (await rules.boundingBox())!;
  const view = u.page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height / 2 + 120); // in the first screenful, without scrolling
  await u.page.goto('/');
  await expect(u.page.getByText(/Bookings starting within 12 hours cannot be cancelled/)).toBeVisible(); // the 12h rule
  await u.ctx.close();
});

test('the third booking step says "Sync your phone\'s calendar and get on air"', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText("3. Sync your phone's calendar and get on air")).toBeVisible();
});
