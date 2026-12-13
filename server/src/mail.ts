import nodemailer, { type Transporter } from 'nodemailer';
import { normalizeEmail } from './auth';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Free-form tag for dev tooling: 'verify' | 'reset' | 'booking'. */
  kind?: string;
  /** Extracted secret for dev/test convenience (verification code or reset token). Never set in smtp mode. */
  secret?: string;
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}
export interface SentMail extends MailMessage {
  at: string;
}

export type MailMode = 'smtp' | 'dev';
export interface MailSettings {
  mode: MailMode;
  from: string;
  smtp?: { host: string; port: number; secure: boolean; user: string; pass: string };
  /** dev mode: print the mail (incl. codes) to the console */
  log?: boolean;
}

/**
 * Fire-and-forget mailer. `enqueue` never throws and never rejects: failures are logged only,
 * so mail trouble can never fail or slow down a request.
 * In dev mode messages are kept in an in-memory outbox (and logged); in smtp mode nothing is retained.
 */
export class Mailer {
  readonly mode: MailMode;
  readonly outbox: SentMail[] = [];
  private transport: Transporter | null = null;
  constructor(
    private settings: MailSettings,
    private logger: { info: (m: string) => void; error: (m: string) => void } = console as never,
  ) {
    this.mode = settings.mode;
    if (settings.mode === 'smtp' && settings.smtp) {
      const s = settings.smtp;
      this.transport = nodemailer.createTransport({
        host: s.host,
        port: s.port,
        secure: s.secure,
        auth: { user: s.user, pass: s.pass },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
      });
    }
  }

  /** Like enqueue, but tells whether the mail server accepted the message (used where a failure must be retried). */
  async send(msg: MailMessage): Promise<boolean> {
    try {
      if (this.mode === 'dev') {
        this.enqueue(msg);
        return true;
      }
      const { secret: _s, kind: _k, ...mail } = msg;
      await this.transport!.sendMail({ from: this.settings.from, ...mail });
      return true;
    } catch (e) {
      this.logger.error(`[MAIL] send to ${msg.to} failed: ${(e as Error).message}`);
      return false;
    }
  }

  enqueue(msg: MailMessage): void {
    try {
      if (this.mode === 'dev') {
        this.outbox.push({ ...msg, at: new Date().toISOString() });
        if (this.outbox.length > 500) this.outbox.shift();
        const files = msg.attachments?.map((a) => `${a.filename} (${a.content.length} bytes)`).join(', ');
        if (this.settings.log !== false) {
          this.logger.info(
            `\n[MAIL:DEV] to=${msg.to} subject=${JSON.stringify(msg.subject)}\n${msg.text}${files ? `\nAttachments: ${files}` : ''}\n[/MAIL:DEV]\n`,
          );
        }
        return;
      }
      const { secret: _s, kind: _k, ...mail } = msg;
      void this.transport!
        .sendMail({ from: this.settings.from, ...mail })
        .catch((e: Error) => this.logger.error(`[MAIL] send to ${msg.to} failed: ${e.message}`));
    } catch (e) {
      this.logger.error(`[MAIL] enqueue failed: ${(e as Error).message}`);
    }
  }
}

export interface MailEnv {
  NODE_ENV?: string;
  MAIL_DEV?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  MAIL_FROM?: string;
}

/**
 * MAIL_FROM must contain a real address ("Name <addr@host>" or just "addr@host"). Docker Compose env files, systemd and
 * Node each treat quotes a little differently, so stray surrounding quotes are removed. Without a valid address the
 * sender falls back to SMTP_USER (keeping the display name) and a warning says so, because most mail servers reject a
 * "From" without an address and every message would silently be lost.
 */
export function resolveFrom(rawFrom: string | undefined, smtpUser: string | undefined): { from: string | null; warning: string | null } {
  const unquote = (s: string) => s.trim().replace(/^(["'])(.*)\1$/s, '$2').trim();
  const raw = unquote(rawFrom ?? '');
  if (!raw) return { from: null, warning: null };
  const angle = /^(.*)<([^<>]*)>\s*$/s.exec(raw);
  const address = normalizeEmail(angle ? angle[2] : raw);
  const name = (angle ? angle[1] : address ? '' : raw).replace(/["<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim();
  if (address) return { from: name ? `${name} <${address}>` : address, warning: null };
  const user = normalizeEmail(smtpUser ?? '');
  if (user)
    return {
      from: name ? `${name} <${user}>` : user,
      warning: 'MAIL_FROM does not contain an email address: using SMTP_USER as the sender address. Set MAIL_FROM to: Name <address@example.org>',
    };
  return { from: null, warning: 'MAIL_FROM does not contain an email address and SMTP_USER is not an address either: mail may be rejected.' };
}

export interface ResolvedMail {
  settings: MailSettings;
  /** Non-fatal configuration notes to print at start-up. */
  notes: string[];
  /** dev outbox HTTP endpoint allowed: only with MAIL_DEV=true AND NODE_ENV != production */
  devOutbox: boolean;
  warning: string | null;
}

/** Decide mail mode from the environment. Throws when production has no SMTP and MAIL_DEV is not true. */
export function resolveMail(env: MailEnv): ResolvedMail {
  const production = env.NODE_ENV === 'production';
  const mailDev = env.MAIL_DEV === 'true';
  const smtpOk = !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
  const resolved = resolveFrom(env.MAIL_FROM, env.SMTP_USER);
  const from = resolved.from || env.SMTP_USER || 'YOTA Serbia <no-reply@localhost>';
  const notes = resolved.warning ? [resolved.warning] : [];
  if (smtpOk && !mailDev) {
    return {
      settings: {
        mode: 'smtp',
        from,
        smtp: {
          host: env.SMTP_HOST!,
          port: Number(env.SMTP_PORT || 465),
          secure: (env.SMTP_SECURE ?? 'true') !== 'false',
          user: env.SMTP_USER!,
          pass: env.SMTP_PASS!,
        },
      },
      devOutbox: false,
      notes,
      warning: null,
    };
  }
  if (production && !mailDev) {
    throw new Error(
      'SMTP is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS) and NODE_ENV=production. Refusing to start: ' +
        'users could never receive verification codes. Configure SMTP, or set MAIL_DEV=true to log emails to the console (insecure).',
    );
  }
  return {
    settings: { mode: 'dev', from },
    notes,
    devOutbox: mailDev && !production,
    warning: production
      ? 'MAIL_DEV=true in PRODUCTION: emails (including verification codes) are only printed to the server log and NOT delivered.'
      : 'SMTP is not configured: emails are NOT delivered, they are printed to this console (dev transport). Fill SMTP_* in .env to send real mail.',
  };
}
