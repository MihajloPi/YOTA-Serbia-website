import type { MailMessage } from './mail';
import { comboShort, fmtBand, fmtDeadline, fmtInstantUtc, fmtRangeSerbia, fmtRangeUtc, type Lang } from './format';
import { groupPairs } from './bookingRules';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const p = (s: string) => `<p>${esc(s).replace(/\n/g, '<br>')}</p>`;
const link = (url: string) => `<p><a href="${esc(url)}">${esc(url)}</a></p>`;
const table = (rows: [string, string][]) => `<table cellpadding="4">${rows.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('')}</table>`;
const lines = (rows: [string, string][]) => rows.map(([k, v]) => `${k}: ${v}`).join('\n');

/** Added to EVERY email by compose(), in the recipient's language. */
export const AUTO_NOTE: Record<Lang, string> = {
  'sr-Latn': 'Ovu poruku je automatski generisao YOTA sajt:',
  hu: 'Ezt az üzenetet a YOTA weboldal automatikusan generálta:',
  en: 'This message was generated automatically by the YOTA website:',
};

/** The only way an email is built: wraps the body and appends the common footer with PUBLIC_URL. */
function compose(m: { to: string; kind: string; subject: string; text: string; html: string; lang: Lang; site: string; secret?: string; attachments?: MailMessage['attachments'] }): MailMessage {
  const { lang, site, text, html, ...rest } = m;
  const url = site.replace(/\/+$/, '');
  return {
    ...rest,
    text: `${text}\n\n-- \n${AUTO_NOTE[lang]} ${url}\n`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:auto;color:#14213d">${html}<hr><p style="font-size:12px;color:#46536f">${esc(AUTO_NOTE[lang])} <a href="${esc(url)}">${esc(url)}</a></p></div>`,
  };
}

// Placeholder names are deliberate: `operator` is the person's own callsign (greeting),
// `station` is the shared YOTA callsign (YT/YU..YOTA) being booked.
const SIGN: Record<Lang, string> = { 'sr-Latn': '73,\nYOTA tim Srbija', hu: '73,\nYOTA Csapat Szerbia', en: '73,\nYOTA Team Serbia' };
/** Who a mail greets: the first name (if known) with the callsign, else the callsign alone. */
export type Recipient = string | { callsign: string; firstName?: string };
const who = (r: Recipient) => (typeof r === 'string' ? r : r.firstName ? `${r.firstName} (${r.callsign})` : r.callsign);
const GREET: Record<Lang, (r: Recipient) => string> = {
  'sr-Latn': (r) => `Zdravo ${who(r)},`,
  hu: (r) => `Szia ${who(r)}!`,
  en: (r) => `Hi ${who(r)},`,
};

/** "Mode" in the singular or plural, depending on how many modes the booking holds. */
const MODE_LABEL: Record<Lang, [string, string]> = { 'sr-Latn': ['Mod', 'Modovi'], hu: ['Üzemmód', 'Üzemmódok'], en: ['Mode', 'Modes'] };

/** "Band" in the singular or plural. */
const BAND_LABEL: Record<Lang, [string, string]> = { 'sr-Latn': ['Opseg', 'Opsezi'], hu: ['Sáv', 'Sávok'], en: ['Band', 'Bands'] };

/** What a booking or session holds. `pairs` (exact band/mode pairs) wins over `bands` x `modes`. */
interface Tags { bands?: string[]; modes?: string[]; pairs?: { band: string; mode: string }[]; mhz?: Record<string, string> }
const COMBO_LABEL: Record<Lang, string> = { 'sr-Latn': 'Opsezi i modovi', hu: 'Sávok és üzemmódok', en: 'Bands and modes' };

function tagGroups(s: Tags) {
  const pairs = s.pairs ?? (s.bands ?? []).flatMap((band) => (s.modes ?? []).map((mode) => ({ band, mode })));
  return groupPairs(pairs);
}
/** Table rows for what is held: "Bands" + "Modes" when it is one band-set x mode-set, else one honest "Bands and modes" row. */
function comboRows(lang: Lang, s: Tags): [string, string][] {
  const term = (v: string) => TERMS[lang][v] ?? v;
  const bandName = (x: string) => fmtBand(term(x), s.mhz?.[x] ? { [term(x)]: s.mhz[x] } : undefined);
  const groups = tagGroups(s);
  if (groups.length === 0) return [];
  if (groups.length === 1) {
    const g = groups[0];
    return [[BAND_LABEL[lang][g.bands.length > 1 ? 1 : 0], g.bands.map(bandName).join(', ')], [MODE_LABEL[lang][g.modes.length > 1 ? 1 : 0], g.modes.map(term).join(', ')]];
  }
  return [[COMBO_LABEL[lang], groups.map((g) => `${g.bands.map(bandName).join(', ')}: ${g.modes.map(term).join(', ')}`).join('; ')]];
}

/**
 * What the missed-log counter is, stated exactly as the code works: sessions whose deadline passed without a log are
 * "missed"; a session that has its log in time resets the count to 0; at 3 in a row booking is paused (login and
 * sending logs still work, the administrator can lift it).
 */
function counterText(lang: Lang, n: number, pending: boolean, banned = false): string {
  const next = n + 1;
  if (banned)
    return {
      'sr-Latn': `Propustila su se ${n} roka za dnevnik zaredom, pa su rezervacije za tvoj nalog pauzirane. I dalje možeš da se prijaviš i šalješ dnevnike; administrator može da ukine pauzu.`,
      hu: `${n} egymást követő naplóhatáridő maradt le, ezért a fiókodon a foglalás szünetel. Továbbra is beléphetsz és küldhetsz naplót; az adminisztrátor feloldhatja a szünetet.`,
      en: `${n} log deadlines in a row were missed, so booking is paused for your account. You can still log in and send logs; the administrator can lift the pause.`,
    }[lang];
  return {
    'sr-Latn': `Trenutno imaš ${n} od 3 propuštena dnevnika zaredom. Kad stigneš do 3, biće ti pauzirane rezervacije na sajtu (i dalje možeš da se prijaviš i šalješ dnevnike; administrator može da ukine pauzu). Dnevnik poslat na vreme za sledeći termin vraća brojač na nulu.${pending ? ` Ako i ovaj dnevnik propustiš, brojač postaje ${next} od 3.` : ''}`,
    hu: `Jelenleg ${n} / 3 egymást követő lekésett naplód van. Ha eléri a 3-at, a foglalás az oldalon szünetel (be tudsz lépni és naplót küldeni; az adminisztrátor feloldhatja a szünetet). A következő időszakra időben beküldött napló nullára állítja a számlálót.${pending ? ` Ha ezt a naplót is lekésed, a számláló ${next} / 3 lesz.` : ''}`,
    en: `You currently have ${n} of 3 missed logs in a row. If you reach 3, you will be banned from booking on the website (you can still log in and send logs; the administrator can lift the ban). A log sent on time for a later session resets the count to 0.${pending ? ` If this log is missed too, the count becomes ${next} of 3.` : ''}`,
  }[lang];
}

/** Label for the same time in Serbian local time (the server does not know the reader's own time zone). */
const SERBIA: Record<Lang, string> = { 'sr-Latn': 'Vreme u Srbiji', hu: 'Szerbiai idő szerint', en: 'Serbian time' };

/** The log rule as told in emails (the website has the same wording in i18n 'log.rule'). */
const LOG_RULE: Record<Lang, string> = {
  'sr-Latn': 'Pošalji dnevnik u roku od 48 sati od kraja svog termina. Podsetićemo te imejlom. Ako rok propustiš tri termina zaredom, rezervacije za tvoj nalog se pauziraju.',
  hu: 'Az időpontod végétől számítva 48 órán belül küldd el a naplót. E-mailben emlékeztetünk. Ha három egymást követő alkalommal lekésed a határidőt, a fiókodon a foglalás szünetel.',
  en: 'Please send your log within 48 hours after your session ends. We will remind you by email. Missing the deadline three sessions in a row pauses booking for your account.',
};

export function verificationEmail(to: string, operator: Recipient, code: string, lang: Lang, site: string): MailMessage {
  const t = {
    'sr-Latn': {
      subject: `Kod za potvrdu YOTA naloga: ${code}`,
      intro: 'Dobrodošlica u YOTA decembar! Tvoj šestocifreni kod za potvrdu registracije je:',
      outro: 'Unesi ovaj kod na sajtu da aktiviraš nalog i rezervišeš svoje termine u etru. Kod važi 15 minuta. Ako se ova registracija ne tiče tebe, ignoriši ovu poruku.',
    },
    hu: {
      subject: `YOTA fiók megerősítő kódod: ${code}`,
      intro: 'Üdvözlünk a YOTA decemberben! A regisztrációd megerősítéséhez szükséges 6 jegyű kód:',
      outro: 'Írd be ezt a kódot a weboldalon a fiókod aktiválásához és az adásidők lefoglalásához. A kód 15 percig érvényes. Ha nem te regisztráltál, hagyd figyelmen kívül ezt az e-mailt.',
    },
    en: {
      subject: `Your YOTA account confirmation code: ${code}`,
      intro: 'Welcome to December YOTA! Your 6-digit registration confirmation code is:',
      outro: 'Enter this code on the website to activate your account and book your operating blocks. The code is valid for 15 minutes. If you did not register, ignore this email.',
    },
  }[lang];
  if (typeof operator !== 'string' && operator.callsign === 'admin') {
    // the site owner setting up the administrator account: clearly not a normal welcome mail
    const a = {
      'sr-Latn': { subject: `ADMIN nalog: kod za postavljanje: ${code}`, intro: 'Neko postavlja ADMINISTRATORSKI nalog na sajtu YOTA. Kod za postavljanje admin naloga je:', outro: 'Unesi ga u istom pregledaču u kome si se registrovao. Kod važi 15 minuta. Ako to nisi ti, ne unosi kod; registruj se sam što pre.' },
      hu: { subject: `ADMIN fiók beállítási kód: ${code}`, intro: 'Valaki a YOTA oldal ADMINISZTRÁTORI fiókját állítja be. Az admin fiók beállítási kódja:', outro: 'Ugyanabban a böngészőben írd be, ahol regisztráltál. A kód 15 percig érvényes. Ha nem te voltál, ne add meg a kódot; regisztrálj magad minél előbb.' },
      en: { subject: `ADMIN account setup code: ${code}`, intro: 'Someone is setting up the ADMINISTRATOR account on the YOTA site. The admin account setup code is:', outro: 'Enter it in the same browser that registered. The code is valid for 15 minutes. If this was not you, do not enter the code; register the account yourself as soon as possible.' },
    }[lang];
    return compose({
      to, lang, site,
      kind: 'verify',
      secret: code,
      subject: a.subject,
      text: `${a.intro}\n\n${code}\n\n${a.outro}\n\n${SIGN[lang]}`,
      html: `${p(a.intro)}<p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>${p(a.outro)}${p(SIGN[lang])}`,
    });
  }
  const hi = GREET[lang](operator);
  return compose({
    to, lang, site,
    kind: 'verify',
    secret: code,
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${code}\n\n${t.outro}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}<p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>${p(t.outro)}${p(SIGN[lang])}`,
  });
}

/** The security code that completes a login (sent after a correct password). */
export function loginCodeEmail(to: string, operator: Recipient, code: string, minutes: number, changePasswordUrl: string, lang: Lang, site: string): MailMessage {
  const t = {
    'sr-Latn': {
      subject: `Sigurnosni kod za YOTA sajt: ${code}`,
      intro: 'Da završiš prijavu na svoj YOTA nalog, unesi ovaj sigurnosni kod:',
      outro: `Kod važi ${minutes} minuta. Ako se ne radi o tvojoj prijavi, ne unosi kod i odmah promeni lozinku:`,
    },
    hu: {
      subject: `YOTA biztonsági kód: ${code}`,
      intro: 'A YOTA fiókodba való bejelentkezés befejezéséhez írd be ezt a biztonsági kódot:',
      outro: `${minutes} percig érvényes. Ha nem te jelentkezel be, ne add meg a kódot, és változtasd meg azonnal a jelszavadat:`,
    },
    en: {
      subject: `Your YOTA security code: ${code}`,
      intro: 'To finish signing in to your YOTA account, enter this security code:',
      outro: `It is valid for ${minutes} minutes. If this was not you, do not enter the code and change your password now:`,
    },
  }[lang];
  const hi = GREET[lang](operator);
  return compose({
    to, lang, site,
    kind: 'login',
    secret: code,
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${code}\n\n${t.outro}\n${changePasswordUrl}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}<p style="font-size:32px;letter-spacing:6px;font-weight:bold">${code}</p>${p(t.outro)}${link(changePasswordUrl)}${p(SIGN[lang])}`,
  });
}

export function resetEmail(to: string, operator: Recipient, url: string, lang: Lang, site: string): MailMessage {
  const t = {
    'sr-Latn': {
      subject: 'Link za promenu lozinke – YOTA Srbija',
      intro: 'Primili smo zahtev za promenu tvoje lozinke. Otvori sledeći link da postaviš novu lozinku (važi 30 minuta, jednokratno):',
      outro: 'Ako zahtev za promenu lozinke ne potiče od tebe, slobodno ignoriši ovaj imejl; lozinka ostaje nepromenjena.',
    },
    hu: {
      subject: 'Jelszó-visszaállító link – YOTA Szerbia',
      intro: 'Kérelmet kaptunk a jelszavad megváltoztatására. Nyisd meg az alábbi linket az új jelszó beállításához (30 percig érvényes, egyszer használható):',
      outro: 'Ha nem te kérted ezt a módosítást, nyugodtan hagyd figyelmen kívül ezt az e-mailt; a jelszavad nem változik.',
    },
    en: {
      subject: 'Password reset link – YOTA Serbia',
      intro: 'We received a request to reset your password. Open this link to set a new password (valid 30 minutes, single use):',
      outro: 'If you did not request this change, you can safely ignore this email; your password stays unchanged.',
    },
  }[lang];
  const hi = GREET[lang](operator);
  return compose({
    to, lang, site,
    kind: 'reset',
    secret: new URL(url).searchParams.get('token') ?? '',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${url}\n\n${t.outro}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}${link(url)}${p(t.outro)}${p(SIGN[lang])}`,
  });
}

const TERMS: Record<Lang, Record<string, string>> = {
  'sr-Latn': { Satellite: 'Satelit', Other: 'Ostalo' },
  hu: { Satellite: 'Műhold', Other: 'Egyéb' },
  en: {},
};

export function bookingEmail(
  to: string,
  b: { callsign: string; firstName?: string; station: string; bands: string[]; modes: string[]; mhz?: Record<string, string>; startMs: number; endMs: number; lockHours: number; nowMs?: number },
  mySlotsUrl: string,
  lang: Lang,
  site: string,
): MailMessage {
  const term = (v: string) => TERMS[lang][v] ?? v;
  const range = fmtRangeUtc(b.startMs, b.endMs, lang);
  const short = comboShort(lang, [{ bands: b.bands, modes: b.modes }], term);
  const t = {
    'sr-Latn': {
      subject: `Potvrda termina: ${b.station} (${short})`,
      intro: 'Tvoj termin u etru je uspešno rezervisan! Evo pregleda:',
      l: ['Pozivni znak stanice', 'Vreme', 'Opseg', 'Mod'],
      outro: 'Ne zaboravi da vodiš uredan elektronski dnevnik (ADIF) i pošalješ ga preko sajta, poštuješ satnicu i uživaš u prazničnom radu!',
      manage: 'Tvoji termini:',
      log: 'Pošalji dnevnik:',
      sign: '73 i srećna Nova godina,\nYOTA tim Srbija',
    },
    hu: {
      subject: `Időpont visszaigazolása: ${b.station} (${short})`,
      intro: 'Az adásidőd sikeresen lefoglalva! Íme a részletek:',
      l: ['Állomás hívójele', 'Időpont', 'Sáv', 'Üzemmód'],
      outro: 'Ne felejts el pontos elektronikus naplót (ADIF) vezetni és az oldalon keresztül elküldeni, tartsd be az időkeretet, és élvezd az ünnepi rádiózást!',
      manage: 'Időpontjaid:',
      log: 'Napló küldése:',
      sign: '73 és Boldog Új Évet,\nYOTA Csapat Szerbia',
    },
    en: {
      subject: `Booking confirmed: ${b.station} (${short})`,
      intro: 'Your operating block is confirmed! Here are the details:',
      l: ['Station callsign', 'Time', 'Band', 'Mode'],
      outro: 'Remember to keep an accurate electronic log (ADIF) and send it through the website, stick to your time slot, and enjoy the holiday operating!',
      manage: 'Your bookings:',
      log: 'Send your log:',
      sign: '73 and Happy New Year,\nYOTA Team Serbia',
    },
  }[lang];
  const hi = GREET[lang]({ callsign: b.callsign, firstName: b.firstName });
  // Only blocks that start inside the lock window are locked: all of them, none, or the first part ("bar deo").
  const SLOT = 30 * 60_000;
  const lockEnd = b.nowMs === undefined ? -Infinity : b.nowMs + b.lockHours * 3600_000;
  const lastStart = b.endMs - SLOT;
  const cutoff = Math.ceil(lockEnd / SLOT) * SLOT; // first block that is NOT locked
  const lockState: 'none' | 'all' | 'part' = b.startMs >= lockEnd ? 'none' : lastStart < lockEnd ? 'all' : 'part';
  const cut = Number.isFinite(cutoff) ? fmtInstantUtc(cutoff, lang) : "";
  const lock = {
    none: {
      'sr-Latn': `Termin možeš da otkažeš ili skratiš najkasnije ${b.lockHours} h pre početka svakog bloka; posle toga se obrati administratoru.`,
      hu: `Az időpontot minden blokk kezdete előtt legkésőbb ${b.lockHours} órával mondhatod le vagy rövidítheted; utána kérd az adminisztrátort.`,
      en: `You can cancel or shorten this booking until ${b.lockHours} hours before each block starts; after that, ask the site administrator.`,
    },
    all: {
      'sr-Latn': `Termin počinje za manje od ${b.lockHours} h, pa ga ne možeš da otkažeš ili skratiš samostalno; ako ti je to potrebno, obrati se administratoru.`,
      hu: `Az időpont ${b.lockHours} órán belül kezdődik, ezért nem tudod magad lemondani vagy rövidíteni; ha szükséges, kérd az adminisztrátort.`,
      en: `This block starts in less than ${b.lockHours} hours, so you cannot cancel or shorten it yourself; if you need to, ask the site administrator.`,
    },
    part: {
      'sr-Latn': `Blokove koji počinju pre ${cut} više ne možeš da otkažeš ili skratiš samostalno (obrati se administratoru); ostale možeš najkasnije ${b.lockHours} h pre početka svakog bloka.`,
      hu: `A(z) ${cut} előtt kezdődő blokkokat már nem tudod magad lemondani vagy rövidíteni (kérd az adminisztrátort); a többit minden blokk kezdete előtt legkésőbb ${b.lockHours} órával.`,
      en: `Blocks that start before ${cut} can no longer be cancelled or shortened by you (ask the site administrator); you can cancel or shorten the later ones until ${b.lockHours} hours before each starts.`,
    },
  }[lockState][lang];
  const rows: [string, string][] = [
    [t.l[0], b.station], [t.l[1], range], [SERBIA[lang], fmtRangeSerbia(b.startMs, b.endMs, lang)], ...comboRows(lang, { bands: b.bands, modes: b.modes, mhz: b.mhz }),
  ];
  const logUrl = mySlotsUrl.replace(/\/my-slots$/, '/send-log');
  return compose({
    to, lang, site,
    kind: 'booking',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${lines(rows)}\n\n${t.outro}\n\n${lock}\n\n${LOG_RULE[lang]}\n\n${t.manage} ${mySlotsUrl}\n${t.log} ${logUrl}\n\n${t.sign}`,
    html: `${p(hi)}${p(t.intro)}${table(rows)}${p(t.outro)}${p(lock)}${p(LOG_RULE[lang])}<p>${esc(t.manage)} <a href="${esc(mySlotsUrl)}">${esc(mySlotsUrl)}</a><br>${esc(t.log)} <a href="${esc(logUrl)}">${esc(logUrl)}</a></p>${p(t.sign)}`,
  });
}

/** To the site owner when an operator sends a log; the file is attached. */
export function logNotificationEmail(
  to: string,
  l: { operator: string; station: string; note: string; filename: string; qsos: number; size: number; content: Buffer; uploadedMs?: number; sessions?: { startMs: number; endMs: number; bands: string[]; modes: string[]; pairs?: { band: string; mode: string }[] }[]; mhz?: Record<string, string> },
  adminUrl: string,
  lang: Lang,
  site: string,
): MailMessage {
  const t = {
    'sr-Latn': { subject: `Novi dnevnik: ${l.operator} (${l.station})`, intro: 'Stigao je novi dnevnik (u prilogu).', l: ['Operater', 'Stanica', 'Broj QSO', 'Veličina', 'Napomena'] },
    hu: { subject: `Új napló: ${l.operator} (${l.station})`, intro: 'Új napló érkezett (mellékletben).', l: ['Operátor', 'Állomás', 'QSO-k száma', 'Méret', 'Megjegyzés'] },
    en: { subject: `New log: ${l.operator} (${l.station})`, intro: 'A new log has arrived (attached).', l: ['Operator', 'Station', 'QSO count', 'Size', 'Note'] },
  }[lang];
  const extra = {
    'sr-Latn': { sess: 'Termin', none: 'nijedan otvoren termin nije čekao ovaj dnevnik', fwd: 'Prosledi ovaj dnevnik glavnim organizatorima YOTA.', up: 'Poslato (UTC)' },
    hu: { sess: 'Időpont', none: 'egyetlen nyitott időpont sem várt erre a naplóra', fwd: 'Továbbítsd ezt a naplót a YOTA fő szervezőinek.', up: 'Beküldve (UTC)' },
    en: { sess: 'Session', none: 'no open session was waiting for this log', fwd: 'Please pass this log on to the main YOTA organisers.', up: 'Uploaded (UTC)' },
  }[lang];
  const sess = (l.sessions ?? []).map((x): [string, string] => {
    const what = comboRows(lang, { bands: x.bands, modes: x.modes, pairs: x.pairs, mhz: l.mhz }).map(([, v]) => v).join(' / ');
    return [extra.sess, `${l.station}${what ? ` (${what})` : ''}, ${fmtRangeUtc(x.startMs, x.endMs, lang)} (${fmtRangeSerbia(x.startMs, x.endMs, lang)})`];
  });
  const rows: [string, string][] = [
    [t.l[0], l.operator], [t.l[1], l.station], ...(sess.length ? sess : ([[extra.sess, extra.none]] as [string, string][])),
    ...(l.uploadedMs ? ([[extra.up, new Date(l.uploadedMs).toISOString().replace('T', ' ').slice(0, 16)]] as [string, string][]) : []),
    [t.l[2], String(l.qsos)], [t.l[3], `${Math.ceil(l.size / 1024)} kB`], [t.l[4], l.note || '-'],
  ];
  return compose({
    to, lang, site,
    kind: 'log',
    subject: t.subject,
    text: `${t.intro}\n\n${lines(rows)}\n\n${extra.fwd}\n\n${adminUrl}`,
    html: `${p(t.intro)}${table(rows)}${p(extra.fwd)}${link(adminUrl)}`,
    attachments: [{ filename: l.filename, content: l.content, contentType: 'text/plain' }],
  });
}

interface SessionInfo { operator: string; firstName?: string; station: string; startMs: number; endMs: number; bands?: string[]; modes?: string[]; pairs?: { band: string; mode: string }[]; mhz?: Record<string, string> }

/** About an hour before a session: time to set up. */
export function startReminderEmail(
  to: string,
  s: SessionInfo & { bands: string[]; modes: string[]; mhz?: Record<string, string> },
  mySlotsUrl: string,
  lang: Lang,
  site: string,
): MailMessage {
  const t = {
    'sr-Latn': {
      subject: `Za sat vremena si u etru: ${s.station}`,
      intro: 'Tvoj termin počinje za otprilike sat vremena. Pripremi svoju stanicu, proveri antenu i uživaj u etru!',
      l: ['Pozivni znak stanice', 'Vreme (UTC)', 'Vreme u Srbiji', 'Opseg', 'Mod'],
      log: 'Posle termina pošalji ADIF dnevnik u roku od 48 sati.',
      manage: 'Tvoji termini:',
    },
    hu: {
      subject: `Egy óra múlva adásban vagy: ${s.station}`,
      intro: 'Az időpontod körülbelül egy óra múlva kezdődik. Készítsd elő az állomásodat, ellenőrizd az antennát, és jó rádiózást!',
      l: ['Állomás hívójele', 'Időpont (UTC)', 'Szerbiai idő szerint', 'Sáv', 'Üzemmód'],
      log: 'Az időpont után 48 órán belül küldd el az ADIF-naplót.',
      manage: 'Időpontjaid:',
    },
    en: {
      subject: `You are on air in one hour: ${s.station}`,
      intro: 'Your session starts in about an hour. Set up your station, check your antenna and enjoy the airwaves!',
      l: ['Station callsign', 'Time (UTC)', 'Serbian time', 'Band', 'Mode'],
      log: 'After your session, send your ADIF log within 48 hours.',
      manage: 'Your bookings:',
    },
  }[lang];
  const hi = GREET[lang]({ callsign: s.operator, firstName: s.firstName });
  const rows: [string, string][] = [
    [t.l[0], s.station], [t.l[1], fmtRangeUtc(s.startMs, s.endMs, lang)], [t.l[2], fmtRangeSerbia(s.startMs, s.endMs, lang)], ...comboRows(lang, s),
  ];
  return compose({
    to, lang, site,
    kind: 'start-reminder',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${lines(rows)}\n\n${t.log}\n\n${t.manage} ${mySlotsUrl}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}${table(rows)}${p(t.log)}<p>${esc(t.manage)} <a href="${esc(mySlotsUrl)}">${esc(mySlotsUrl)}</a></p>${p(SIGN[lang])}`,
  });
}

/** Reminder 1, 2 or 3 (the last one) that a log is still missing. */
export function logReminderEmail(
  to: string,
  s: SessionInfo & { stage: number; deadlineMs: number; hoursLeft: number; strikes?: number },
  logUrl: string,
  lang: Lang,
  site: string,
): MailMessage {
  const last = s.stage >= 3;
  const h = s.hoursLeft;
  const t = {
    'sr-Latn': {
      subject: last ? `Poslednji podsetnik: još oko ${h} h za dnevnik (${s.station})` : `Podsetnik: pošalji dnevnik za ${s.station}`,
      intro: last
        ? `Ovo je poslednji podsetnik: do roka je ostalo još oko ${h} h. Hvala ti na vremenu u etru, pošalji nam dnevnik!`
        : `Hvala ti na vremenu u etru! Još čekamo tvoj dnevnik; do roka je ostalo oko ${h} h.`,
      l: ['Pozivni znak stanice', 'Tvoj termin', 'Rok'],
      send: 'Pošalji dnevnik:',
    },
    hu: {
      subject: last ? `Utolsó emlékeztető: még kb. ${h} óra a napló elküldésére (${s.station})` : `Emlékeztető: küldd el a(z) ${s.station} naplót`,
      intro: last
        ? `Ez az utolsó emlékeztető: a határidőig kb. ${h} óra van hátra. Köszönjük, hogy adásban voltál, küldd el a naplót!`
        : `Köszönjük, hogy adásban voltál! Még várjuk a naplódat; a határidőig kb. ${h} óra van hátra.`,
      l: ['Állomás hívójele', 'Az időpontod', 'Határidő'],
      send: 'Napló küldése:',
    },
    en: {
      subject: last ? `Last reminder: about ${h} h left to send your log (${s.station})` : `Reminder: please send your log for ${s.station}`,
      intro: last
        ? `This is the last reminder: about ${h} h left until the deadline. Thank you for being on air, please send us your log!`
        : `Thank you for being on air! We are still waiting for your log; about ${h} h are left until the deadline.`,
      l: ['Station callsign', 'Your session', 'Deadline'],
      send: 'Send your log:',
    },
  }[lang];
  const hi = GREET[lang]({ callsign: s.operator, firstName: s.firstName });
  const counter = counterText(lang, s.strikes ?? 0, true);
  const rows: [string, string][] = [
    [t.l[0], s.station], [t.l[1], fmtRangeUtc(s.startMs, s.endMs, lang)], [SERBIA[lang], fmtRangeSerbia(s.startMs, s.endMs, lang)], ...comboRows(lang, s), [t.l[2], fmtDeadline(s.deadlineMs, lang)],
  ];
  return compose({
    to, lang, site,
    kind: 'reminder',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${lines(rows)}\n\n${t.send} ${logUrl}\n\n${LOG_RULE[lang]}\n\n${counter}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}${table(rows)}<p>${esc(t.send)} <a href="${esc(logUrl)}">${esc(logUrl)}</a></p>${p(LOG_RULE[lang])}${p(counter)}${p(SIGN[lang])}`,
  });
}

/** A deadline passed without a log. */
export function strikeEmail(to: string, s: SessionInfo & { strikes: number }, logUrl: string, lang: Lang, site: string): MailMessage {
  const t = {
    'sr-Latn': {
      subject: `Propušten rok za dnevnik (${s.station})`,
      intro: `Nismo dobili dnevnik za tvoj termin na ${s.station} u roku. Propuštenih rokova zaredom: ${s.strikes} od 3. Dnevnik i dalje možeš da pošalješ, a sledeći termin sa dnevnikom na vreme vraća brojač na nulu.`,
      send: 'Pošalji dnevnik:',
    },
    hu: {
      subject: `Lekésett naplóhatáridő (${s.station})`,
      intro: `A(z) ${s.station} hívójelen töltött időpontodról nem érkezett meg időben a napló. Egymás utáni lekésett határidők: ${s.strikes} / 3. A naplót továbbra is elküldheted, és a következő, időben beküldött napló lenullázza a számlálót.`,
      send: 'Napló küldése:',
    },
    en: {
      subject: `Log deadline missed (${s.station})`,
      intro: `We did not receive the log for your session on ${s.station} in time. Missed deadlines in a row: ${s.strikes} of 3. You can still send the log, and your next log sent on time resets the count.`,
      send: 'Send your log:',
    },
  }[lang];
  const hi = GREET[lang]({ callsign: s.operator, firstName: s.firstName });
  const L3 = { 'sr-Latn': ['Pozivni znak stanice', 'Tvoj termin'], hu: ['Állomás hívójele', 'Az időpontod'], en: ['Station callsign', 'Your session'] }[lang];
  const rows: [string, string][] = [[L3[0], s.station], [L3[1], fmtRangeUtc(s.startMs, s.endMs, lang)], [SERBIA[lang], fmtRangeSerbia(s.startMs, s.endMs, lang)], ...comboRows(lang, s)];
  const counter = counterText(lang, s.strikes, false, s.strikes >= 3);
  return compose({
    to, lang, site,
    kind: 'strike',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${lines(rows)}\n\n${counter}\n\n${t.send} ${logUrl}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}${table(rows)}${p(counter)}<p>${esc(t.send)} <a href="${esc(logUrl)}">${esc(logUrl)}</a></p>${p(SIGN[lang])}`,
  });
}

/** Booking paused after three missed deadlines in a row: to the operator. */
export function banEmail(to: string, operator: Recipient, logUrl: string, lang: Lang, site: string, cancelledBlocks = 0): MailMessage {
  const count = counterText(lang, 3, false, true);
  const cancelled = {
    'sr-Latn': cancelledBlocks > 0 ? ` Tvoji budući termini (${cancelledBlocks}) su otkazani.` : '',
    hu: cancelledBlocks > 0 ? ` A jövőbeli időpontjaidat (${cancelledBlocks}) töröltük.` : '',
    en: cancelledBlocks > 0 ? ` Your future bookings (${cancelledBlocks} blocks) have been cancelled.` : '',
  }[lang];
  const t = {
    'sr-Latn': {
      subject: 'Rezervacije za tvoj nalog su pauzirane',
      intro: `Tri roka za dnevnik zaredom su propuštena, pa su rezervacije za tvoj nalog pauzirane.${cancelled} I dalje možeš da se prijaviš i pošalješ dnevnike. Administrator sajta može ponovo da ti omogući rezervacije.`,
      send: 'Pošalji dnevnik:',
    },
    hu: {
      subject: 'A fiókodon a foglalás szünetel',
      intro: `Egymás után három naplóhatáridőt lekéstél, ezért a fiókodon a foglalás szünetel.${cancelled} Továbbra is beléphetsz és küldhetsz naplót. Az oldal adminisztrátora újra engedélyezheti a foglalást.`,
      send: 'Napló küldése:',
    },
    en: {
      subject: 'Booking is paused for your account',
      intro: `Three log deadlines in a row were missed, so booking is paused for your account.${cancelled} You can still log in and send logs. The site administrator can restore booking.`,
      send: 'Send your log:',
    },
  }[lang];
  const hi = GREET[lang](operator);
  return compose({
    to, lang, site,
    kind: 'ban',
    subject: t.subject,
    text: `${hi}\n\n${t.intro}\n\n${count}\n\n${t.send} ${logUrl}\n\n${SIGN[lang]}`,
    html: `${p(hi)}${p(t.intro)}${p(count)}<p>${esc(t.send)} <a href="${esc(logUrl)}">${esc(logUrl)}</a></p>${p(SIGN[lang])}`,
  });
}

/** ... and to the site owner. */
export function banAdminEmail(to: string, operator: string, cancelledBlocks: number, adminUrl: string, lang: Lang, site: string): MailMessage {
  const t = {
    'sr-Latn': { subject: `Pauzirane rezervacije: ${operator}`, intro: `Operater ${operator} je propustio tri roka za dnevnik zaredom. Rezervacije su pauzirane. Otkazanih budućih blokova: ${cancelledBlocks}.` },
    hu: { subject: `Foglalás felfüggesztve: ${operator}`, intro: `${operator} operátor egymás után három naplóhatáridőt lekésett. A foglalás szünetel. Törölt jövőbeli blokkok: ${cancelledBlocks}.` },
    en: { subject: `Booking paused: ${operator}`, intro: `Operator ${operator} missed three log deadlines in a row. Booking is paused. Future blocks cancelled: ${cancelledBlocks}.` },
  }[lang];
  return compose({ to, lang, site, kind: 'ban-admin', subject: t.subject, text: `${t.intro}\n\n${adminUrl}`, html: `${p(t.intro)}${link(adminUrl)}` });
}
