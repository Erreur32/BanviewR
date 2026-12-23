import { describe, expect, it } from 'vitest';
import { filterOrigin, settingPrints, toText } from './filterOrigin.ts';

const OLD = `[INCLUDES]
before = common.conf
[DEFAULT]
_daemon = sshd
[Definition]
# a comment
failregex = ^Failed <HOST>$
            ^Invalid <HOST>$
ignoreregex =
maxlines = 1
`;
const NEW = OLD.replace('_daemon = sshd', '_daemon = sshd(?:-session)?').replace('^Invalid', '^[iI]nvalid');
const known = { sshd: [{ version: '1.0.2', settings: toText(settingPrints(OLD)) }] };
const origin = (kept: string, name = 'sshd') => filterOrigin(name, kept, NEW, known);

describe('filterOrigin', () => {
  it("knows fail2ban's own older filter, whatever its comments and spacing", () => {
    expect(origin(OLD)).toEqual({ state: 'stock', version: '1.0.2', own: [] });
    const spaced = OLD.replace('# a comment', '; mine\n').replace('            ^Invalid', '\t^Invalid');
    expect(origin(spaced)).toEqual({ state: 'stock', version: '1.0.2', own: [] });
  });

  it('names the settings added, changed or removed here, never their content', () => {
    expect(origin(OLD.replace('[Definition]', '[Definition]\nallowipv6 = auto'))).toEqual({
      state: 'own',
      version: '1.0.2',
      own: ['allowipv6'],
    });
    expect(origin(OLD.replace('^Failed <HOST>$', '^Failed <HOST>$\n            ^secret <HOST>$')).own).toEqual([
      'failregex',
    ]);
    expect(origin(OLD.replace('maxlines = 1\n', '')).own).toEqual(['maxlines']);
  });

  it('does not count what was already taken from the new filter', () => {
    expect(origin(OLD.replace('_daemon = sshd', '_daemon = sshd(?:-session)?')).state).toBe('stock');
    expect(origin(`# only a comment\n${NEW}`)).toEqual({ state: 'stock', version: null, own: [] });
  });

  it('concludes nothing on a filter it does not know, or another one of that name', () => {
    const unknown = { state: 'unknown', version: null, own: [] };
    expect(origin(OLD, 'my-app')).toEqual(unknown);
    expect(origin(OLD, 'constructor')).toEqual(unknown);
    expect(origin('[Definition]\nfailregex = ^x <HOST>$\n')).toEqual(unknown);
  });
});
