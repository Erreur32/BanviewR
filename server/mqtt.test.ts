import { X509Certificate } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer, type Server as TlsServer } from 'node:tls';
import { afterEach, describe, expect, it } from 'vitest';
import { MQTT_DEFAULTS, mqttUrl, webhookBody } from '../shared/notifications.ts';
import { makeCertificate } from './agentTls.ts';
import { publish, publishAll } from './mqtt.ts';
import { discoveryMessages } from './notifications.ts';
import { pw } from './test-utils.ts';

let broker: Server | undefined;
afterEach(() => new Promise((resolve) => (broker ? broker.close(resolve) : resolve(null))));

// Reads an MQTT string at offset: 2-byte length, then the bytes
const readString = (buf: Buffer, at: number) => {
  const length = buf.readUInt16BE(at);
  return { value: buf.subarray(at + 2, at + 2 + length).toString('utf8'), next: at + 2 + length };
};

// Single-byte remaining length is enough for these small test packets
function parsePackets(data: Buffer) {
  const packets: { type: number; body: Buffer }[] = [];
  for (let at = 0; at < data.length; ) {
    const length = data[at + 1] ?? 0;
    packets.push({ type: data[at] ?? 0, body: data.subarray(at + 2, at + 2 + length) });
    at += 2 + length;
  }
  return packets;
}

// Answers CONNACK with `code`, records what the client sent
function startBroker(code: number) {
  const received: Buffer[] = [];
  broker = createServer((socket) => {
    socket.on('data', (data) => {
      received.push(data);
      if (data[0] === 0x10) socket.write(Buffer.from([0x20, 2, 0, code]));
    });
  });
  return new Promise<{ port: number; received: Buffer[] }>((resolve) =>
    broker?.listen(0, '127.0.0.1', () => {
      const address = broker?.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, received });
    }),
  );
}

describe('MQTT publish', () => {
  it('connects with the credentials and publishes to the topic', async () => {
    const { port, received } = await startBroker(0);
    const secret = pw('mqtt');
    await publish(`mqtt://bvr:${secret}@127.0.0.1:${port}/banviewr/events`, '{"event":"test"}', 2000);
    await new Promise((r) => setTimeout(r, 50));
    const [connect, published, disconnect] = parsePackets(Buffer.concat(received));

    expect(connect?.type).toBe(0x10);
    const body = connect?.body ?? Buffer.alloc(0);
    expect(readString(body, 0).value).toBe('MQTT');
    // Level 4, clean session + username + password
    expect([body[6], body[7]]).toEqual([4, 0xc2]);
    const clientId = readString(body, 10);
    const username = readString(body, clientId.next);
    expect(clientId.value).toMatch(/^banviewr-/);
    expect(username.value).toBe('bvr');
    expect(readString(body, username.next).value).toBe(secret);

    expect(published?.type).toBe(0x30);
    const topic = readString(published?.body ?? Buffer.alloc(0), 0);
    expect(topic.value).toBe('banviewr/events');
    expect(published?.body.subarray(topic.next).toString()).toBe('{"event":"test"}');
    expect(disconnect?.type).toBe(0xe0);
  });

  it('reports a refusal and an unreachable broker without the URL', async () => {
    const { port } = await startBroker(5);
    await expect(publish(`mqtt://127.0.0.1:${port}/t`, 'x', 2000)).rejects.toThrow(
      'Refused: wrong credentials or not authorized',
    );
    await expect(publish('mqtt://127.0.0.1:1/t', 'x', 2000)).rejects.toThrow('ECONNREFUSED');
  });

  it('accepts only usable broker URLs', () => {
    const check = (target: string) => webhookBody.safeParse({ name: 'm', kind: 'mqtt', target }).success;
    expect(check('mqtt://broker.lan/banviewr/events')).toBe(true);
    expect(check(`mqtts://bvr:${pw('m')}@broker.lan:8883/bans`)).toBe(true);
    for (const bad of [
      'https://broker.lan/t',
      'mqtt://broker.lan',
      'mqtt://broker.lan/bans/#',
      `mqtt://:${pw('m')}@broker.lan/t`,
    ]) {
      expect(check(bad), bad).toBe(false);
    }
  });
});

// A broker that acknowledges: CONNACK, then a PUBACK for each QoS 1 PUBLISH
type Seen = { flags: number; topic: string; payload: string };
let tlsBroker: TlsServer | undefined;
afterEach(() => new Promise((resolve) => (tlsBroker ? tlsBroker.close(resolve) : resolve(null))));
function answer(socket: Socket, seen: Seen[], clientIds: string[]) {
  socket.on('data', (data) => {
    for (const p of parsePackets(data)) {
      if (p.type === 0x10) {
        clientIds.push(readString(p.body, 10).value);
        socket.write(Buffer.from([0x20, 2, 0, 0]));
      } else if ((p.type & 0xf0) === 0x30) {
        const topic = readString(p.body, 0);
        const qos = (p.type >> 1) & 3;
        const payloadAt = topic.next + (qos ? 2 : 0);
        seen.push({ flags: p.type & 0x0f, topic: topic.value, payload: p.body.subarray(payloadAt).toString() });
        if (qos === 1) socket.write(Buffer.from([0x40, 2, p.body[topic.next] ?? 0, p.body[topic.next + 1] ?? 0]));
      }
    }
  });
}
function startAckBroker() {
  const seen: Seen[] = [];
  const clientIds: string[] = [];
  broker = createServer((socket) => answer(socket, seen, clientIds));
  return new Promise<{ port: number; seen: Seen[]; clientIds: string[] }>((resolve) =>
    broker?.listen(0, '127.0.0.1', () => {
      const address = broker?.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, seen, clientIds });
    }),
  );
}

describe('MQTT options', () => {
  it('waits for the PUBACKs at QoS 1, keeps retain and a fixed client id', async () => {
    const { port, seen, clientIds } = await startAckBroker();
    const options = { ...MQTT_DEFAULTS, qos: 1 as const, clientId: 'banviewr-monitor' };
    await publishAll(
      `mqtt://127.0.0.1:${port}/bvr`,
      [
        { topic: 'bvr', payload: '{"a":1}', retain: true },
        { topic: 'bvr/last_ban', payload: '{"b":2}', retain: false },
      ],
      options,
      2000,
    );
    expect(clientIds).toEqual(['banviewr-monitor']);
    // QoS 1 (0x02), retain (0x01) on the first only
    expect(seen).toEqual([
      { flags: 0x03, topic: 'bvr', payload: '{"a":1}' },
      { flags: 0x02, topic: 'bvr/last_ban', payload: '{"b":2}' },
    ]);
  });

  it('times out at QoS 1 when the broker never acknowledges', async () => {
    const { port } = await startBroker(0);
    await expect(publish(`mqtt://127.0.0.1:${port}/t`, 'x', 500, { ...MQTT_DEFAULTS, qos: 1 })).rejects.toThrow(
      'Timeout',
    );
  });

  it('checks the broker certificate as asked: public CAs, its own CA, or not at all', async () => {
    const made = makeCertificate('broker', '127.0.0.1');
    const seen: Seen[] = [];
    tlsBroker = createTlsServer({ key: made.key, cert: made.cert }, (socket) =>
      answer(socket as unknown as Socket, seen, []),
    );
    const port = await new Promise<number>((resolve) =>
      tlsBroker?.listen(0, '127.0.0.1', () => {
        const address = tlsBroker?.address();
        resolve(typeof address === 'object' && address ? address.port : 0);
      }),
    );
    const url = `mqtts://127.0.0.1:${port}/bvr`;
    await expect(publish(url, 'x', 2000, { ...MQTT_DEFAULTS, tls: 'verify' })).rejects.toThrow();
    await publish(url, 'ca', 2000, { ...MQTT_DEFAULTS, tls: 'ca', ca: made.cert });
    await publish(url, 'none', 2000, { ...MQTT_DEFAULTS, tls: 'insecure' });
    expect(seen.map((m) => m.payload)).toEqual(['ca', 'none']);
    expect(new X509Certificate(made.cert).ca).toBe(true);
  });

  it('builds the URL from the form fields', () => {
    const url = mqttUrl({
      host: 'broker.lan',
      port: 8883,
      tls: true,
      username: 'b v',
      password: 'p@ss:/',
      topic: 'a b/ev',
    });
    expect(url).toBe('mqtts://b%20v:p%40ss%3A%2F@broker.lan:8883/a%20b/ev');
    expect(mqttUrl({ host: 'fd00::1', port: 1883, tls: false, username: '', password: 'x', topic: 't' })).toBe(
      'mqtt://[fd00::1]:1883/t',
    );
    expect(webhookBody.safeParse({ name: 'm', kind: 'mqtt', target: url }).success).toBe(true);
  });

  it('announces a Last ban sensor to Home Assistant, its state retained', () => {
    const notice = {
      event: 'bans' as const,
      instance: 'monitor',
      bans: [{ ip: '203.0.113.7', jail: 'sshd', bannedAt: '', bantime: 600, failures: 5, country: 'FR' }],
    };
    const [config, state] = discoveryMessages({ id: 4, name: 'ha' }, 'banviewr/events', notice);
    expect(config?.topic).toBe('homeassistant/sensor/banviewr_4/last_ban/config');
    expect(config?.retain).toBe(true);
    expect(JSON.parse(config?.payload ?? '{}').state_topic).toBe('banviewr/events/last_ban');
    expect(state).toEqual({
      topic: 'banviewr/events/last_ban',
      retain: true,
      payload: expect.stringContaining('"ip":"203.0.113.7"'),
    });
    expect(discoveryMessages({ id: 4, name: 'ha' }, 't', { event: 'test' })).toHaveLength(1);
  });
});
