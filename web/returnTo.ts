// Where to go once signed in: the page asked for before the sign-in page, e.g. a link from
// another tool (LogviewR, MyServices) to /config or /hosts/1/ips/203.0.113.5.
// Only a path of this app is kept: anything else could send the user to another site.

const AUTH_PAGES = ['/login', '/setup', '/change-password'];
const MAX_LENGTH = 2000;

export function safeReturnPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > MAX_LENGTH) return undefined;
  // One leading slash: "//host" and "/\host" are read by browsers as another site
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return undefined;
  // Control characters (tab, newline) are dropped by URL parsers and could hide a "//"
  for (const char of raw) if (char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f) return undefined;
  const path = raw.split(/[?#]/, 1)[0] ?? '';
  if (AUTH_PAGES.some((page) => path === page || path.startsWith(`${page}/`))) return undefined;
  // The dashboard is where sign-in goes anyway
  return raw === '/' ? undefined : raw;
}

// Search params of the sign-in and password change pages
export function returnSearch(search: Record<string, unknown>): { next?: string } {
  const next = safeReturnPath(search.next);
  return next ? { next } : {};
}
