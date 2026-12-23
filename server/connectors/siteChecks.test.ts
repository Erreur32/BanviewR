import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSiteChecks } from './siteChecks.ts';

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'bvr-sites-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const file = (name: string, lines: string[]) => {
  const path = join(dir, name);
  writeFileSync(path, `${lines.join('\n')}\n`);
  return path;
};
const times = (n: number, line: string) => Array<string>(n).fill(line);
const npm = (host: string, client: string) =>
  `[19/Dec/2026:10:00:00 +0100] - 404 404 - GET https ${host} "/wp-login.php" [Client ${client}] [Length 150] "curl" "-"`;
const CF = '172.68.10.20';
const VISITOR = '203.0.113.7';

describe('site checks', () => {
  it('tells the sites whose visitors are logged as Cloudflare, site by site', async () => {
    const path = file('proxy-host-1_access.log', [
      ...times(10, npm('masked.example.com', CF)),
      ...times(10, npm('direct.example.com', VISITOR)),
      ...times(8, npm('mixed.example.com', VISITOR)),
      ...times(2, npm('mixed.example.com', CF)),
      npm('quiet.example.com', CF),
    ]);
    const { files, sites } = await readSiteChecks([path]);
    expect(files).toBe(1);
    expect(Object.fromEntries(sites.map((s) => [s.site, s.state]))).toEqual({
      'masked.example.com': 'masked',
      'mixed.example.com': 'partial',
      'quiet.example.com': 'few',
      'direct.example.com': 'ok',
    });
    expect(sites[0]?.site).toBe('masked.example.com');
  });

  it('reads the combined formats, IPv6 included, and names the file when no site is written', async () => {
    const vhost = file(
      'vhosts.log',
      times(6, `shop.example.com:443 2606:4700::1 - - [19/Dec/2026:10:00:00 +0100] "GET / HTTP/1.1" 200 5 "-" "-"`),
    );
    const plain = file('access.log', times(6, `${CF} - - [19/Dec/2026:10:00:00 +0100] "GET / HTTP/1.1" 200 5 "-" "-"`));
    const { sites } = await readSiteChecks([vhost, plain]);
    expect(sites).toContainEqual({
      site: 'shop.example.com',
      named: true,
      lines: 6,
      cloudflare: 6,
      state: 'masked',
    });
    expect(sites).toContainEqual({ site: 'access.log', named: false, lines: 6, cloudflare: 6, state: 'masked' });
  });

  it('only looks at the latest requests, so a fixed proxy shows', async () => {
    const path = file('fixed.log', [
      ...times(300, npm('fixed.example.com', CF)),
      ...times(200, npm('fixed.example.com', VISITOR)),
    ]);
    expect((await readSiteChecks([path])).sites[0]?.state).toBe('ok');
  });

  it('takes a stray Cloudflare address, or a program hosted there, for no fault', async () => {
    const path = file('proxy-host-3_access.log', [
      ...times(198, npm('stray.example.com', VISITOR)),
      ...times(2, npm('stray.example.com', CF)),
      ...times(20, npm('worker.example.com', '2a06:98c0:3600::103')),
    ]);
    const { sites } = await readSiteChecks([path]);
    expect(sites.map((s) => [s.site, s.state, s.cloudflare])).toEqual([
      ['stray.example.com', 'ok', 2],
      ['worker.example.com', 'ok', 0],
    ]);
  });

  it('leaves other logs out and counts the unreadable ones', async () => {
    const auth = file('auth.log', times(9, `Dec 19 10:00:00 host sshd[1]: Failed password for root from ${CF} port 1`));
    expect(await readSiteChecks([auth, join(dir, 'gone.log')])).toEqual({ files: 1, unreadable: 1, sites: [] });
  });
});
