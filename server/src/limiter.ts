/** Tiny in-memory fixed-window limiter. Single-process deployment, so memory is enough. */
export class Limiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number,
  ) {}

  private entry(key: string) {
    const t = this.now();
    let e = this.hits.get(key);
    if (!e || e.resetAt <= t) {
      e = { count: 0, resetAt: t + this.windowMs };
      this.hits.set(key, e);
      if (this.hits.size > 20000) this.sweep();
    }
    return e;
  }
  private sweep() {
    const t = this.now();
    for (const [k, v] of this.hits) if (v.resetAt <= t) this.hits.delete(k);
  }
  /** Seconds until the key may try again, or 0 when currently allowed (does not count). */
  blockedFor(key: string): number {
    const e = this.hits.get(key);
    const t = this.now();
    if (!e || e.resetAt <= t || e.count < this.max) return 0;
    return Math.max(1, Math.ceil((e.resetAt - t) / 1000));
  }
  /** Count one event; returns seconds to wait if the limit has now been exceeded, else 0. */
  hit(key: string): number {
    const e = this.entry(key);
    e.count++;
    return e.count > this.max ? Math.max(1, Math.ceil((e.resetAt - this.now()) / 1000)) : 0;
  }
  /** Count a failure; blocks once `max` failures were recorded. */
  fail(key: string): void {
    this.entry(key).count++;
  }
  reset(key: string): void {
    this.hits.delete(key);
  }
}

export interface Limits {
  authIpPerMin: number; // every auth request, per IP (lenient)
  loginFailIpCallsign: number; // failed logins per IP+callsign per 5 min
  loginFailCallsign: number; // failed logins per callsign (any IP) per 15 min
  mailIpPer15m: number; // emails requested (register/resend/forgot) per IP
  mailPerAddressPerHour: number; // emails sent to one address
  apiWriteIpPerMin: number; // any state-changing /api request per IP
  pwChangeFail: number; // wrong "current password" per account per 15 min
  logUploadsPerHour: number; // radio log uploads per account
  loginMailPerAccountPerHour: number; // login code emails per account
  loginMailIpPer15m: number; // login code emails requested from one IP
  loginMailPerAddressPerHour: number; // login code emails to one address
  loginMailPerDay: number; // login code emails in total (keeps the mailbox quota for verification and reset mails)
}

export const DEFAULT_LIMITS: Limits = {
  authIpPerMin: 60,
  loginFailIpCallsign: 8,
  loginFailCallsign: 20,
  mailIpPer15m: 10,
  mailPerAddressPerHour: 5,
  apiWriteIpPerMin: 240,
  pwChangeFail: 8,
  logUploadsPerHour: 10,
  loginMailPerAccountPerHour: 6,
  loginMailIpPer15m: 12,
  loginMailPerAddressPerHour: 6,
  loginMailPerDay: 250,
};
