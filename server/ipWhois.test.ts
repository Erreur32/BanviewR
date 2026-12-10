import { describe, expect, it, vi } from 'vitest';
import { lookupWhois, parseRdap } from './ipWhois.ts';

const RIPE = {
  handle: '192.0.2.0 - 192.0.2.255',
  name: 'EXAMPLE-NET',
  startAddress: '192.0.2.0',
  endAddress: '192.0.2.255',
  country: 'FR',
  type: 'ASSIGNED PA',
  cidr0_cidrs: [{ v4prefix: '192.0.2.0', length: 24 }],
  events: [
    { eventAction: 'registration', eventDate: '2010-01-02T00:00:00Z' },
    { eventAction: 'last changed', eventDate: '2024-05-06T00:00:00Z' },
  ],
  entities: [
    {
      roles: ['registrant'],
      vcardArray: ['vcard', [['fn', {}, 'text', 'Example SAS']]],
      entities: [
        {
          roles: ['abuse'],
          vcardArray: [
            'vcard',
            [
              ['email', {}, 'text', 'abuse@example.net'],
              ['email', {}, 'text', 'not mail'],
            ],
          ],
        },
      ],
    },
  ],
};

describe('RDAP lookup', () => {
  it('keeps the network, its holder and its abuse contact', () => {
    expect(parseRdap(RIPE as Parameters<typeof parseRdap>[0], 'rdap.db.ripe.net', ['host.example.net'])).toEqual({
      registry: 'rdap.db.ripe.net',
      name: 'EXAMPLE-NET',
      handle: '192.0.2.0 - 192.0.2.255',
      range: '192.0.2.0 - 192.0.2.255',
      cidrs: ['192.0.2.0/24'],
      country: 'FR',
      type: 'ASSIGNED PA',
      holder: 'Example SAS',
      abuse: ['abuse@example.net'],
      registered: '2010-01-02T00:00:00Z',
      updated: '2024-05-06T00:00:00Z',
      hostnames: ['host.example.net'],
    });
  });

  it('asks rdap.org for the address only, and reports a refusal', async () => {
    const fetcher = vi.fn(async () => Response.json(RIPE));
    const whois = await lookupWhois('192.0.2.7', fetcher as unknown as typeof fetch);
    expect(String((fetcher.mock.calls[0] as unknown[])[0])).toBe('https://rdap.org/ip/192.0.2.7');
    expect(whois.name).toBe('EXAMPLE-NET');
    const refused = vi.fn(async () => new Response('', { status: 429 }));
    await expect(lookupWhois('192.0.2.7', refused as unknown as typeof fetch)).rejects.toThrow('HTTP 429');
  });
});
