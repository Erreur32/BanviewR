import { isIP } from 'node:net';
import { basename } from 'node:path';
import { type SiteChecks, siteState } from '../../shared/siteChecks.ts';
import { isCloudflareProxy } from '../allowlist.ts';
import { readLine } from '../banTarget.ts';
import { tail } from './jailChecks.ts';

// Who the web server believes its visitors are, site by site, from the end of each log. A reverse
// proxy behind Cloudflare that does not restore the visitor's address logs Cloudflare's instead.

const TAIL_BYTES = 128 * 1024;
const MAX_FILES = 200;
const MAX_SITES = 200;
const MAX_LINE = 4000;
// The latest requests of a site only: once its proxy is fixed, the check says so soon after
const RECENT = 200;

// Nginx Proxy Manager writes "[Client 1.2.3.4]", the others start with the address, after the
// site's name at most
const NPM_CLIENT = /\[Client ([0-9a-fA-F:.]{2,45})\]/;
function clientOf(line: string) {
  const npm = NPM_CLIENT.exec(line)?.[1];
  if (npm) return isIP(npm) ? npm : null;
  return (
    line
      .slice(0, 400)
      .split(/\s+/, 3)
      .find((word) => isIP(word) !== 0) ?? null
  );
}

type Seen = Map<string, { named: boolean; fromCloudflare: boolean[] }>;

function readRequest(full: string, file: string, seen: Seen, fromCloudflare: (ip: string) => boolean) {
  const line = full.slice(0, MAX_LINE);
  const { domain, path } = readLine(line);
  // Not a web request (sshd, mail)
  const client = path === undefined ? null : clientOf(line);
  if (!client) return;
  const site = domain?.toLowerCase() ?? basename(file).slice(0, 253);
  const entry = seen.get(site) ?? { named: domain !== undefined, fromCloudflare: [] };
  entry.fromCloudflare.push(fromCloudflare(client));
  seen.set(site, entry);
}

export async function readSiteChecks(files: string[]): Promise<SiteChecks> {
  const seen: Seen = new Map();
  // The same addresses come back on thousands of lines
  const known = new Map<string, boolean>();
  const fromCloudflare = (ip: string) => {
    const is = known.get(ip) ?? isCloudflareProxy(ip);
    known.set(ip, is);
    return is;
  };
  let read = 0;
  let unreadable = 0;
  for (const file of files.slice(0, MAX_FILES)) {
    const text = await tail(file, TAIL_BYTES).catch(() => null);
    if (text === null) {
      unreadable++;
      continue;
    }
    read++;
    for (const line of text.split('\n')) readRequest(line, file, seen, fromCloudflare);
  }
  const sites = [...seen].map(([site, { named, fromCloudflare }]) => {
    const recent = fromCloudflare.slice(-RECENT);
    const cloudflare = recent.filter(Boolean).length;
    return { site, named, lines: recent.length, cloudflare, state: siteState(recent.length, cloudflare) };
  });
  // Faults first, then the busiest: the names come from the Host header, junk ones have few lines
  sites.sort((a, b) => b.cloudflare - a.cloudflare || b.lines - a.lines || (a.site < b.site ? -1 : 1));
  return { files: read, unreadable, sites: sites.slice(0, MAX_SITES) };
}
