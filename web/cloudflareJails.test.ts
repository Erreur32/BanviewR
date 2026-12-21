import { describe, expect, it } from 'vitest';
import { jailKind } from './cloudflareJails.ts';

const jail = (name: string, config: { filter?: string; port?: string; logpath?: string } = {}) => ({
  name,
  config: {
    name,
    enabled: true,
    filter: config.filter ?? null,
    bantime: null,
    findtime: null,
    maxretry: null,
    port: config.port ?? null,
    logpath: config.logpath ?? null,
  },
});

describe('jailKind', () => {
  it('puts recidive apart', () => {
    expect(jailKind(jail('recidive'))).toBe('repeat');
    expect(jailKind(jail('repeat-offenders', { filter: 'recidive' }))).toBe('repeat');
  });
  it('sees a web jail from its port', () => {
    expect(jailKind(jail('custom', { port: 'http,https' }))).toBe('web');
    expect(jailKind(jail('custom', { port: '80,443' }))).toBe('web');
  });
  it('sees a web jail from its name, filter or log', () => {
    expect(jailKind(jail('npm-4xx'))).toBe('web');
    expect(jailKind(jail('npm-auth'))).toBe('web');
    expect(jailKind(jail('blog', { logpath: '/var/log/nginx/access.log' }))).toBe('web');
  });
  it('leaves SSH and mail out', () => {
    expect(jailKind(jail('sshd', { port: 'ssh' }))).toBe('other');
    expect(jailKind(jail('sshd'))).toBe('other');
    expect(jailKind(jail('postfix', { port: 'smtp,465,submission' }))).toBe('other');
  });
  it('trusts a non web port over the name', () => {
    expect(jailKind(jail('web-ssh', { port: '22' }))).toBe('other');
  });
  it('works without a config', () => {
    expect(jailKind({ name: 'nginx-botsearch', config: null })).toBe('web');
    expect(jailKind({ name: 'dovecot', config: null })).toBe('other');
  });
});

describe('jailKind on a real list, names only', () => {
  it('splits it as expected', () => {
    const web =
      'apache-auth apache-badbots apache-botsearch apache-credentials-scan apache-noscript apache-overflows apache-shellshock custom-hack-attempts custom-logwatch-forbidden custom-logwatch-notfound custom_bad_word nextcloud npm-4xx npm-auth opengist-auth';
    for (const name of web.split(' ')) expect(jailKind({ name, config: null }), name).toBe('web');
    for (const name of ['postfix', 'postfix-sasl', 'samba', 'sshd'])
      expect(jailKind({ name, config: null }), name).toBe('other');
    expect(jailKind({ name: 'recidive', config: null })).toBe('repeat');
  });
});
