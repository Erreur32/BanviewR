import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FIREWALL_TOOLS, type FirewallTool, type FirewallTools, HOST_FILE } from '../../shared/config.ts';
import { readIniSections, readJailSections } from './jailConfig.ts';

// Where each tool's program lives on a Debian, Ubuntu, RHEL or Alpine machine
const PROGRAMS: Record<FirewallTool, string> = {
  iptables: 'iptables',
  ipset: 'ipset',
  nft: 'nft',
  firewalld: 'firewall-cmd',
  ufw: 'ufw',
};
const DIRS = ['/usr/sbin', '/usr/bin', '/sbin', '/bin', '/usr/local/sbin', '/usr/local/bin'];

// The host's /usr mounted read-only at /host/usr lets a container see the host's programs
export const HOST_ROOT = '/host';

// Where to look for the programs fail2ban runs: the machine itself, the host's /usr mounted in this
// container, or nowhere (a container next to a host fail2ban sees its own programs, not the host's)
export function toolsRoot(ownFail2ban: boolean, inContainer = existsSync('/.dockerenv')): string | null {
  if (existsSync(join(HOST_ROOT, 'usr'))) return HOST_ROOT;
  if (!inContainer || ownFail2ban) return '';
  return null;
}

// lstat: a link to a program (iptables -> /etc/alternatives/...) counts, wherever it points from here
export async function detectFirewallTools(root: string | null): Promise<FirewallTools | null> {
  if (root === null) return null;
  const found = async (program: string) => {
    for (const dir of DIRS) {
      if (
        await lstat(join(root, dir, program)).then(
          () => true,
          () => false,
        )
      )
        return true;
    }
    return false;
  };
  const entries = await Promise.all(FIREWALL_TOOLS.map(async (tool) => [tool, await found(PROGRAMS[tool])] as const));
  return Object.fromEntries(entries) as FirewallTools;
}

// action.d's file names, without .conf or .local, each once
export async function listActions(confDir: string) {
  const files = await readdir(join(confDir, 'action.d')).catch(() => [] as string[]);
  return [...new Set(files.filter((f) => /\.(conf|local)$/.test(f)).map((f) => f.replace(/\.(conf|local)$/, '')))].sort(
    (a, b) => a.localeCompare(b),
  );
}

// [DEFAULT] banaction as fail2ban reads it (its file order), and in BanviewR's machine file alone
export function readBanactions(confDir: string) {
  const pick = (section: Record<string, string> | undefined) => ({
    banaction: section?.banaction ?? null,
    banactionAllports: section?.banaction_allports ?? null,
  });
  const own = readIniSections([join(confDir, 'jail.d', HOST_FILE)]).get('DEFAULT');
  const hostFile = existsSync(join(confDir, 'jail.d', HOST_FILE)) ? pick(own) : null;
  return { defaults: pick(readJailSections(confDir).get('DEFAULT')), hostFile };
}

// The machine file: [DEFAULT] with the banactions chosen, names checked by the caller
export function hostFileContent(banaction: string | null, banactionAllports: string | null) {
  const lines = [
    "# Written by BanviewR: this machine's own ban actions, chosen on its Library page.",
    '# The library templates never set one, so the same template works on every machine.',
    '[DEFAULT]',
  ];
  if (banaction) lines.push(`banaction = ${banaction}`);
  if (banactionAllports) lines.push(`banaction_allports = ${banactionAllports}`);
  return `${lines.join('\n')}\n`;
}

// A copy of the config folder made of links, with one file of jail.d or filter.d replaced (null:
// left out): fail2ban's config test reads it as it would read the real one, nothing is written there
export async function shadowConfig(confDir: string, dir: 'jail.d' | 'filter.d', name: string, content: string | null) {
  const shadow = await mkdtemp(join(tmpdir(), 'bvr-dryrun-'));
  try {
    // Every entry but the one replaced, as a link to the real one
    const linkAll = async (from: string, to: string, except: string) => {
      const entries = await readdir(from).catch(() => [] as string[]);
      await Promise.all(entries.filter((e) => e !== except).map((e) => symlink(join(from, e), join(to, e))));
    };
    await linkAll(confDir, shadow, dir);
    await mkdir(join(shadow, dir));
    await linkAll(join(confDir, dir), join(shadow, dir), name);
    if (content !== null) await writeFile(join(shadow, dir, name), content, { mode: 0o644 });
    return { path: shadow, drop: () => rm(shadow, { recursive: true, force: true }) };
  } catch (err) {
    await rm(shadow, { recursive: true, force: true });
    throw err;
  }
}
