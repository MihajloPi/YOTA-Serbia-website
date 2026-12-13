import { pickBands, pickModesIn } from './pick';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';

const PW = 'correct-horse-9';
const emailOf = (cs: string) => `${cs.toLowerCase()}@example.org`;

/** Read the newest mail of a kind for an address from the dev-only outbox (server runs with MAIL_DEV=true). */
async function mailSecret(request: APIRequestContext, to: string, kind: 'verify' | 'reset' | 'booking' | 'login'): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const r = await request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=${kind}`);
    const mails = (await r.json()).mails as { secret?: string }[];
    if (mails.length) return mails[mails.length - 1].secret ?? '';
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no ${kind} mail for ${to}`);
}
const mailCount = async (request: APIRequestContext, to: string, kind: string) =>
  ((await (await request.get(`/api/dev/outbox?to=${encodeURIComponent(to)}&kind=${kind}`)).json()).mails as unknown[]).length;

async function register(page: Page, callsign: string, password = PW) {
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('First name').fill('Petar');
  await page.getByLabel('Last name').fill('Petrović');
  await page.getByLabel('Email').fill(emailOf(callsign));
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
}
async function confirmCode(page: Page, callsign: string) {
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  const code = await mailSecret(page.request, emailOf(callsign), 'verify');
  await page.getByLabel('Confirmation code').fill(code);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
}
/** Log in with callsign + password, then the security code that is emailed on every login. */
async function loginWithCode(page: Page, callsign: string, password = PW, to = emailOf(callsign)) {
  await page.goto('/login');
  await page.getByLabel('Callsign').fill(callsign);
  await page.getByLabel('Password').fill(password);
  const before = await mailCount(page.request, to, 'login');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Security code' })).toBeVisible();
  for (let i = 0; i < 30 && (await mailCount(page.request, to, 'login')) === before; i++) await page.waitForTimeout(200);
  await page.getByLabel('Security code').fill(await mailSecret(page.request, to, 'login'));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
}
/** Tick exactly these modes in the booking dialog. */
async function pickModes(dlg: ReturnType<Page['getByRole']>, want: string[]) {
  await pickModesIn(dlg as never, want);
}
async function signup(browser: Browser, callsign: string, opts: { timezoneId?: string; viewport?: { width: number; height: number } } = {}) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  await register(page, callsign);
  await confirmCode(page, callsign);
  await expect(page).toHaveURL(/\/calendar/);
  return { ctx, page };
}

async function gotoDay(page: Page, station: string, day: string) {
  await page.goto(`/calendar?station=${station}`);
  await page.locator('#jump').fill(day);
}
const slot = (page: Page, iso: string) => page.locator(`button.tl-slot[data-slot="${Date.parse(iso)}"]`);

async function bookRange(page: Page, from: string, to: string, band = '20m', mode: string | string[] = 'SSB') {
  // a slot under another operator's block opens its details first, which offers booking on another band/mode
  const hit = await slot(page, from).evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.tl-block');
  });
  if (hit) {
    const box = (await slot(page, from).boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByRole('button', { name: 'Book this time on another band/mode' }).click();
  } else {
    await slot(page, from).click();
    await slot(page, to).click();
  }
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  await pickBands(dlg as never, [band]);
  await pickModes(dlg, Array.isArray(mode) ? mode : [mode]);
  const confirm = dlg.getByRole('button', { name: 'Confirm booking' });
  if (await confirm.isEnabled()) await confirm.click(); // disabled when the choice clashes with a taken combination
}

test('landing page lists both callsigns and the festive radio art', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'YT26YOTA' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'YU26YOTA' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Christmas tree/ })).toBeVisible();
  await expect(page.getByText('Handhelds', { exact: true })).toBeVisible();
});

test('booking appears live in a second browser, conflicts are rejected, cancel is live, confirmation email sent', async ({ browser }) => {
  const a = await signup(browser, 'YU1AAA');
  const b = await signup(browser, 'YU1BBB');
  await gotoDay(a.page, 'YT26YOTA', '2026-12-20');
  await gotoDay(b.page, 'YT26YOTA', '2026-12-20');
  await expect(b.page.locator('.tl-block')).toHaveCount(0);

  const before = await mailCount(a.page.request, emailOf('YU1AAA'), 'booking');
  await bookRange(a.page, '2026-12-20T10:00:00Z', '2026-12-20T10:30:00Z');
  await expect(a.page.locator('.tl-block.own')).toHaveCount(1);
  await expect(b.page.locator('.tl-block', { hasText: 'YU1AAA' })).toHaveCount(1, { timeout: 10000 });
  expect(await mailCount(a.page.request, emailOf('YU1AAA'), 'booking')).toBe(before + 1);

  // same band+mode conflicts: readable UTC range, no raw ISO, and NO email for the failed booking
  const bBefore = await mailCount(b.page.request, emailOf('YU1BBB'), 'booking');
  // the dialog greys the taken combination (disabled, "taken"); the server also refuses it with the holder's full range
  await bookRange(b.page, '2026-12-20T10:00:00Z', '2026-12-20T10:00:00Z');
  await expect(b.page.getByRole('dialog').getByRole('alert')).toContainText('20m SSB');
  await expect(b.page.getByRole('dialog').getByRole('button', { name: 'Confirm booking' })).toBeDisabled();
  const refused = await b.page.request.post('/api/bookings', { data: { station: 'YT26YOTA', band: '20m', mode: 'SSB', start: '2026-12-20T10:00:00Z', end: '2026-12-20T10:30:00Z' } });
  expect(refused.status()).toBe(409);
  expect((await refused.json()).conflicts[0]).toMatchObject({ callsign: 'YU1AAA', bands: ['20m'] });
  expect(await mailCount(b.page.request, emailOf('YU1BBB'), 'booking')).toBe(bBefore);
  await b.page.getByRole('button', { name: 'Cancel', exact: true }).click();

  // a different mode at the same time is fine
  await bookRange(b.page, '2026-12-20T10:00:00Z', '2026-12-20T10:00:00Z', '20m', 'CW');
  await expect(b.page.locator('.tl-block.own')).toHaveCount(1);

  // cancel via the explicit manage button, live in the other browser
  await a.page.locator('.tl-block.own .tl-manage').click();
  await a.page.getByRole('button', { name: 'All', exact: true }).click(); // nothing is pre-ticked for longer bookings
  await a.page.getByRole('button', { name: 'Cancel selected' }).click();
  await expect(b.page.locator('.tl-block', { hasText: 'YU1AAA' })).toHaveCount(0, { timeout: 10000 });

  const ics = await a.page.request.get('/api/calendar/YT26YOTA.ics');
  expect(ics.headers()['content-type']).toContain('text/calendar');
  const body = await ics.text();
  expect(body).toContain('DTSTART:20261220T100000Z');
  expect(body).toContain('YU1BBB');
  await a.ctx.close(); await b.ctx.close();
});

test('drag-select with the mouse and partial cancel (trim the first block)', async ({ browser }) => {
  const u = await signup(browser, 'YU1DRG');
  await gotoDay(u.page, 'YT26YOTA', '2026-12-22');
  await slot(u.page, '2026-12-22T15:00:00Z').scrollIntoViewIfNeeded();
  await u.page.locator('.tl-scroll').evaluate((el) => { el.scrollTop += 150; });
  const from = await slot(u.page, '2026-12-22T14:00:00Z').boundingBox();
  const to = await slot(u.page, '2026-12-22T15:00:00Z').boundingBox();
  await u.page.mouse.move(from!.x + 20, from!.y + 5);
  await u.page.mouse.down();
  await u.page.mouse.move(to!.x + 20, to!.y + 5, { steps: 6 });
  await u.page.mouse.up();
  const dlg = u.page.getByRole('dialog');
  await expect(dlg).toContainText('Tue 22 Dec 14:00-15:30 UTC');
  await expect(dlg).toContainText('3 blocks of 30 minutes');
  await pickBands(dlg as never, ['40m']);
  await pickModes(dlg, ['FT8']);
  await dlg.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(u.page.locator('.tl-block.own')).toHaveCount(1);
  // remembered choices
  await u.page.reload();
  await u.page.locator('#jump').fill('2026-12-22');
  await slot(u.page, '2026-12-22T18:00:00Z').click();
  await slot(u.page, '2026-12-22T18:00:00Z').click();
  await expect(u.page.getByRole('dialog').locator('fieldset.band-picker').getByRole('checkbox', { name: /^40m/ })).toBeChecked();
  await expect(u.page.getByRole('dialog').getByRole('checkbox', { name: 'FT8' })).toBeChecked();
  await expect(u.page.getByRole('dialog').getByRole('checkbox', { name: 'SSB' })).not.toBeChecked();
  await u.page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // trim: cancel only the first 30-minute block
  await u.page.locator('.tl-block.own .tl-manage').click();
  await u.page.getByRole('button', { name: 'Only the first' }).click();
  await expect(u.page.getByRole('dialog')).toContainText('Blocks to cancel: 1 of 3');
  await u.page.getByRole('button', { name: 'Cancel selected' }).click();
  const mine = await u.page.request.get('/api/my/bookings');
  const list = (await mine.json()).bookings as { start: string }[];
  expect(list.map((x) => x.start)).toEqual(['2026-12-22T14:30:00Z', '2026-12-22T15:00:00Z']);
  await u.ctx.close();
});

test('UTC / Local toggle shifts displayed times but not the booked UTC slot; header shows both clocks', async ({ browser }) => {
  const t = await signup(browser, 'YU1TKY', { timezoneId: 'Asia/Tokyo' });
  await expect(t.page.locator('.clocks')).toContainText('UTC');
  await expect(t.page.locator('.clocks')).toContainText('Local');
  await gotoDay(t.page, 'YU26YOTA', '2026-12-22');
  await expect(t.page.locator('.tl-gutter span').first()).toHaveText('00:00');
  await t.page.getByRole('button', { name: 'Local', exact: true }).click();
  await t.page.locator('#jump').fill('2026-12-22');
  await slot(t.page, '2026-12-22T01:00:00Z').click();
  await slot(t.page, '2026-12-22T01:00:00Z').click();
  const dlg = t.page.getByRole('dialog');
  await expect(dlg).toContainText('01:00-01:30 UTC');
  await expect(dlg).toContainText('10:00-10:30 (Asia/Tokyo, UTC+9)');
  await t.ctx.close();
});

test('last block of the month is bookable and shown as ending at 00:00 UTC next day', async ({ browser }) => {
  const u = await signup(browser, 'YU1NYE');
  await gotoDay(u.page, 'YT26YOTA', '2026-12-31');
  await slot(u.page, '2026-12-31T23:30:00Z').click();
  await slot(u.page, '2026-12-31T23:30:00Z').click();
  await expect(u.page.getByRole('dialog')).toContainText('Thu 31 Dec 23:30-00:00 UTC (Fri 1 Jan)');
  await u.ctx.close();
});

test('foreign callsigns are rejected in the UI and by the API; only YT/YU accepted', async ({ page, request }) => {
  for (const cs of ['DL1ABC', 'W1AW', '9A1A', 'YO3ABC', 'S51XYZ']) {
    await page.goto('/login?register=1');
    await page.getByLabel('Callsign').fill(cs);
    await page.getByLabel('Email').fill('x@example.org');
    await page.getByLabel('Password').fill(PW);
    await page.getByRole('button', { name: 'Sign up', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('only allowed with a Serbian callsign');
  }
  for (const cs of ['DL1ABC', 'W1AW', '9A1A', 'YT1ABC/P', 'УТ1АВС']) {
    const r = await request.post('/api/auth/register', { data: { callsign: cs, email: 'x@example.org', password: PW } });
    expect(r.status(), cs).toBe(400);
    expect((await r.json()).code).toBe('invalid_callsign');
  }
});

test('email is required and unverified accounts cannot log in until the code is entered', async ({ browser, page }) => {
  await page.goto('/login?register=1');
  await page.getByLabel('Callsign').fill('YU1NOM');
  await page.getByLabel('Password').fill(PW);
  await page.getByRole('button', { name: 'Sign up', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Email address is required');

  await register(page, 'YU1VER');
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Send a new code \(\d+ s\)/ })).toBeDisabled();
  // a wrong code is refused and shows the attempts left
  await page.getByLabel('Confirmation code').fill('000000');
  const real = await mailSecret(page.request, emailOf('YU1VER'), 'verify');
  if (real === '000000') test.skip(true, 'random code collided with 000000');
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('not correct');
  await expect(page.getByRole('alert')).toContainText('Attempts left: 4');
  // another browser cannot log in yet
  const other = await browser.newContext();
  const p2 = await other.newPage();
  await p2.goto('/login');
  await p2.getByLabel('Callsign').fill('YU1VER');
  await p2.getByLabel('Password').fill(PW);
  await p2.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(p2.getByRole('heading', { name: 'Confirm your email' })).toBeVisible();
  await other.close();
  // the right code works
  await page.getByLabel('Confirmation code').fill(real);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page).toHaveURL(/\/calendar/);
});

test('forgot password: emailed link sets a new password and signs out old sessions', async ({ browser }) => {
  const u = await signup(browser, 'YU1FRG');
  await u.page.getByRole('button', { name: /Log out/ }).click();
  const fresh = await browser.newContext();
  const p = await fresh.newPage();
  await p.goto('/login');
  await p.getByRole('button', { name: 'Forgot password?' }).click();
  await p.getByLabel('Callsign or email').fill('YU1FRG');
  await p.getByRole('button', { name: 'Send reset link' }).click();
  await expect(p.locator('.alert.ok')).toContainText('If an account');
  // an unknown account gets the very same answer
  await p.getByRole('button', { name: 'Back to log in' }).click();
  await p.getByRole('button', { name: 'Forgot password?' }).click();
  await p.getByLabel('Callsign or email').fill('nobody-at-all@example.org');
  await p.getByRole('button', { name: 'Send reset link' }).click();
  await expect(p.locator('.alert.ok')).toContainText('If an account');
  const token = await mailSecret(p.request, emailOf('YU1FRG'), 'reset');
  await p.goto(`/reset-password?token=${token}`);
  await p.getByLabel('New password').fill('password123');
  await p.getByRole('button', { name: 'Set new password' }).click();
  await expect(p.getByRole('alert')).toContainText('too common');
  await p.getByLabel('New password').fill('a-fresh-passphrase-7');
  await p.getByRole('button', { name: 'Set new password' }).click();
  await expect(p.locator('.alert.ok')).toContainText('password was changed');
  // link is single use
  await p.goto(`/reset-password?token=${token}`);
  await p.getByLabel('New password').fill('another-passphrase-8');
  await p.getByRole('button', { name: 'Set new password' }).click();
  await expect(p.getByRole('alert')).toContainText('invalid or has expired');
  await loginWithCode(p, 'YU1FRG', 'a-fresh-passphrase-7');
  await expect(p).toHaveURL(/\/calendar/);
  await fresh.close(); await u.ctx.close();
});

test('login rate limit shows a friendly countdown', async ({ page }) => {
  await page.goto('/login');
  for (let i = 0; i < 9; i++) {
    await page.getByLabel('Callsign').fill('YU1LIM');
    await page.getByLabel('Password').fill('wrong-password-1');
    const btn = page.getByRole('button', { name: /Log in|Try again/ }).first();
    if (await btn.isDisabled()) break;
    await btn.click();
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole('alert')).toContainText(/Too many attempts. Try again in \d+ (s|min)/);
  await expect(page.getByRole('button', { name: /Try again in \d+ (s|min)/ })).toBeDisabled();
});

test('Serbian (Latin) is the default on a first visit, switch persists, html lang follows', async ({ browser }) => {
  const ctx = await browser.newContext({ locale: 'sr-RS', storageState: { cookies: [], origins: [] } });
  const p = await ctx.newPage();
  await p.goto('/');
  await expect(p.locator('html')).toHaveAttribute('lang', 'sr-Latn');
  await expect(p.getByRole('link', { name: 'Otvori kalendar' })).toBeVisible();
  await expect(p.getByText('Radio-stanice u etru')).toBeVisible();
  await p.getByRole('button', { name: 'English' }).click();
  await expect(p.locator('html')).toHaveAttribute('lang', 'en');
  await expect(p.getByRole('link', { name: 'Open calendar' })).toBeVisible();
  await p.reload();
  await expect(p.getByRole('link', { name: 'Open calendar' })).toBeVisible();
  await p.getByRole('button', { name: 'Srpski (latinica)' }).click();
  await p.goto('/login?register=1');
  await p.getByLabel('Pozivni znak').fill('DL1ABC');
  await p.getByLabel('Imejl').fill('x@example.org');
  await p.getByLabel('Lozinka').fill(PW);
  await p.getByRole('button', { name: 'Registruj se', exact: true }).click();
  await expect(p.getByRole('alert')).toContainText('isključivo sa srpskim pozivnim znakom');
  await ctx.close();
});

test('My slots on a 375px phone: cards, no clipped buttons, upcoming/past split and total hours', async ({ browser }) => {
  const u = await signup(browser, 'YU1MOB', { viewport: { width: 375, height: 700 } });
  await gotoDay(u.page, 'YT26YOTA', '2026-12-23');
  await slot(u.page, '2026-12-23T09:00:00Z').click();
  await slot(u.page, '2026-12-23T10:00:00Z').click();
  await u.page.getByRole('dialog').getByRole('button', { name: 'Confirm booking' }).click();
  await u.page.goto('/my-slots');
  await expect(u.page.getByRole('heading', { name: /Upcoming/ })).toBeVisible();
  await expect(u.page.getByRole('heading', { name: /Past/ })).toBeVisible();
  await expect(u.page.getByRole('status').filter({ hasText: 'Total 1.5 h' })).toBeVisible();
  const btn = u.page.getByRole('button', { name: 'Cancel / trim' });
  const box = await btn.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await u.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await u.ctx.close();
});

test('feed links work on the calendar page (copy feedback, webcal link)', async ({ browser }) => {
  const u = await signup(browser, 'YU1FED');
  await u.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await u.page.goto('/calendar?station=YU26YOTA');
  await u.page.getByText('Subscribe to YU26YOTA calendar').click();
  await u.page.getByRole('button', { name: 'Copy YU26YOTA feed URL' }).click();
  await expect(u.page.getByRole('button', { name: 'Feed URL copied to the clipboard' }).or(u.page.getByText('Feed URL copied to the clipboard').first())).toBeVisible();
  expect(await u.page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/api\/calendar\/YU26YOTA\.ics$/);
  await expect(u.page.getByRole('link', { name: 'Open in calendar app' })).toHaveAttribute('href', /^webcal:\/\/.*\/api\/calendar\/YU26YOTA\.ics$/);
  // a downloaded copy would go stale, so there is no download option anywhere
  await expect(u.page.getByText(/Download \.ics/i)).toHaveCount(0);
  await u.page.goto('/');
  await expect(u.page.getByText(/Download \.ics/i)).toHaveCount(0);
  await u.page.goto('/my-slots');
  await expect(u.page.getByText(/Download \.ics/i)).toHaveCount(0);
  await u.ctx.close();
});

test('admin sees users; pending registrations are hidden; anonymous cannot', async ({ browser, request }) => {
  // the admin account was set up by iteration3.spec.ts, which runs first
  const adm = { ctx: await browser.newContext(), page: null as unknown as Page };
  adm.page = await adm.ctx.newPage();
  await loginWithCode(adm.page, 'admin', PW, 'owner@example.org'); // the admin code goes to ADMIN_EMAIL
  await expect(adm.page.getByRole('button', { name: /Log out/ })).toBeAttached();
  await adm.page.goto('/admin');
  await expect(adm.page.getByRole('heading', { name: /Users/ })).toBeVisible();
  await expect(adm.page.getByRole('cell', { name: 'YU1AAA', exact: true }).first()).toBeVisible();
  await expect(adm.page.getByRole('cell', { name: 'YU1NOM' })).toHaveCount(0);
  const u = await request.get('/api/admin/users');
  expect(u.status()).toBe(401);
  await adm.ctx.close();
});

test('a block starting within 12 hours warns before booking and is locked afterwards', async ({ browser }) => {
  const u = await signup(browser, 'YU1LCK');
  // the first half hour that is at least 2 h ahead; only meaningful while that falls inside December
  const start = Math.ceil((Date.now() + 2 * 3600_000) / 1800_000) * 1800_000;
  test.skip(start < Date.parse('2026-12-01T00:00:00Z') || start >= Date.parse('2026-12-31T23:00:00Z'), 'needs a clock inside the event window');
  const iso = new Date(start).toISOString().replace('.000Z', 'Z');
  await gotoDay(u.page, 'YU26YOTA', iso.slice(0, 10));
  await slot(u.page, iso).click();
  await slot(u.page, iso).click();
  const dlg = u.page.getByRole('dialog');
  await expect(dlg).toContainText('less than 12 hours');
  await pickBands(dlg as never, ['2m']);
  await pickModes(dlg, ['FM']);
  await dlg.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(u.page.locator('.tl-block.own')).toHaveCount(1);
  await u.page.locator('.tl-block.own .tl-manage').click();
  await expect(dlg).toContainText('ask the admin');
  await expect(dlg.getByRole('button', { name: 'Cancel selected' })).toBeDisabled();
  await u.page.goto('/my-slots');
  await expect(u.page.getByText('Locked', { exact: true })).toBeVisible();
  await expect(u.page.getByRole('button', { name: 'Cancel / trim' })).toHaveCount(0);
  const mine = (await (await u.page.request.get('/api/my/bookings')).json()).bookings as { id: number }[];
  const r = await u.page.request.post('/api/bookings/cancel', { data: { ids: mine.map((b) => b.id) } });
  expect((await r.json()).error).toBe('cancel_locked');
  await u.ctx.close();
});
