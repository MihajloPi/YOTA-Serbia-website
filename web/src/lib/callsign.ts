/** Client-side mirror of the server rule (the server is authoritative): <allowed prefix><digit><1-4 letters>, ASCII only. */
export function isAdminName(input: string): boolean {
  return !/[^\x00-\x7F]/.test(input) && input.trim().toLowerCase() === 'admin';
}

/** null = acceptable (a Serbian callsign or the reserved "admin"); otherwise why not. */
export function callsignProblem(input: string, prefixes: string[]): 'foreign' | 'format' | null {
  if (isAdminName(input)) return null;
  if (/[^\x00-\x7F]/.test(input)) return 'format';
  const c = input.trim().toUpperCase();
  const alt = prefixes.map((p) => p.toUpperCase().replace(/[^A-Z0-9]/g, '')).join('|');
  if (new RegExp(`^(?:${alt})[0-9][A-Z]{1,4}$`).test(c)) return null;
  if (!/^(?=.{3,8}$)[A-Z0-9]{1,2}[0-9][A-Z]{1,4}$/.test(c)) return 'format';
  return prefixes.some((p) => c.startsWith(p.toUpperCase())) ? 'format' : 'foreign';
}
