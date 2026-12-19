// The site a ban was about, read from the log lines fail2ban keeps with it (bans.data, "matches").
// Local only, nothing leaves the machine. Formats: Nginx Proxy Manager ("GET https host "/path""),
// Apache vhost_combined ("host:443 1.2.3.4 - - [date] "GET /path HTTP/1.1""), a host written just
// before the request line, and a request line alone for the path.
// The host comes from the request's Host header, written by the attacker: the patterns only take a
// plain token (no nested repetition, lines cut short), isDomain checks it afterwards.

const METHODS = 'GET|POST|HEAD|PUT|DELETE|OPTIONS|PATCH|PROPFIND|CONNECT|TRACE';
const HOST = String.raw`[a-z0-9.-]{1,253}`;
const NPM = new RegExp(String.raw`\b(?:${METHODS}) +(?:https?|-) +(${HOST}) +"([^"\s]{0,2000})`, 'i');
const VHOST = new RegExp(
  String.raw`^(${HOST})(?::\d{1,5})? +\S+ +\S+ +\S+ +\[[^\]]{0,64}\] +"(?:${METHODS}) +(\S{1,2000})`,
  'i',
);
// Custom formats that write the host just before the request ("... - - host "GET /path HTTP/1.1"")
const HOST_REQUEST = new RegExp(String.raw` (${HOST}) +"(?:${METHODS}) +(\S{1,2000}) +HTTP/`, 'i');
const REQUEST = new RegExp(String.raw`"(?:${METHODS}) +(\S{1,2000}) +HTTP/`, 'i');
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LEVEL = /^[a-z]{2,63}$/;
const MAX_PATH = 200;
const MAX_LINE = 4000;
const MAX_LINES = 50;

export type BanTarget = { domain: string; path: string };

// A name with a dot, a letter-only top level and valid labels: not an address, not junk
export function isDomain(name: string) {
  const labels = name.toLowerCase().split('.');
  return labels.length > 1 && TOP_LEVEL.test(labels.at(-1) ?? '') && labels.every((l) => LABEL.test(l));
}

function lineOf(match: unknown) {
  if (typeof match === 'string') return match;
  return Array.isArray(match) ? match.join('') : '';
}

// fail2ban stores each matched line as the pieces of its split: put them back together
function linesOf(matches: unknown): string[] {
  if (!Array.isArray(matches)) return [];
  return matches
    .slice(0, MAX_LINES)
    .map((m) => lineOf(m).slice(0, MAX_LINE))
    .filter(Boolean);
}

export function readLine(line: string): Partial<BanTarget> {
  const site = NPM.exec(line) ?? VHOST.exec(line) ?? HOST_REQUEST.exec(line);
  if (site) return { domain: isDomain(site[1]) ? site[1] : undefined, path: site[2] };
  const request = REQUEST.exec(line);
  return request ? { path: request[1] } : {};
}

const mostCommon = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

// '' when the lines name no site (sshd, a mail server): checked, nothing found
export function banTarget(matchesJson: string | null | undefined): BanTarget {
  let matches: unknown;
  try {
    matches = matchesJson ? JSON.parse(matchesJson) : null;
  } catch {
    matches = null;
  }
  const found = linesOf(matches).map(readLine);
  const domain = mostCommon(found.flatMap((f) => (f.domain ? [f.domain.toLowerCase()] : [])));
  const path = mostCommon(found.flatMap((f) => (f.path ? [f.path.split('?')[0].slice(0, MAX_PATH)] : [])));
  return { domain, path };
}
