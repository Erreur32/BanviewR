import { randomBytes } from 'node:crypto';
import { isIP, connect as tcpConnect } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { MQTT_DEFAULTS, type MqttOptions } from '../shared/notifications.ts';

// Publish-only MQTT 3.1.1 client: connect, publish, wait for the PUBACKs at QoS 1, disconnect.
// A full client library would bring a dozen dependencies for these few packets.

const KEEPALIVE_S = 30;
const MAX_PENDING = 64 * 1024;

const utf8 = (s: string) => {
  const bytes = Buffer.from(s, 'utf8');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
};

// Fixed header: type byte, then the remaining length, 7 bits per byte
function packet(type: number, body: Buffer) {
  const length: number[] = [];
  let n = body.length;
  do {
    const byte = n % 128;
    n = Math.floor(n / 128);
    length.push(n > 0 ? byte | 0x80 : byte);
  } while (n > 0);
  return Buffer.concat([Buffer.from([type, ...length]), body]);
}

// Whole packets at the start of buf, and what is left: TCP may split or merge them
function readPackets(buf: Buffer) {
  const packets: { type: number; body: Buffer }[] = [];
  let at = 0;
  while (at + 2 <= buf.length) {
    let length = 0;
    let shift = 0;
    let i = at + 1;
    for (; i < buf.length && i < at + 5; i++) {
      const byte = buf[i] ?? 0;
      length += (byte & 0x7f) << shift;
      shift += 7;
      if ((byte & 0x80) === 0) break;
    }
    const start = i + 1;
    if (i >= buf.length || start + length > buf.length) break;
    packets.push({ type: buf[at] ?? 0, body: buf.subarray(start, start + length) });
    at = start + length;
  }
  return { packets, rest: buf.subarray(at) };
}

// mqtt://user:password@broker:1883/topic, mqtts:// for TLS. The path is the topic.
export function parseMqttUrl(target: string) {
  const url = new URL(target);
  const secure = url.protocol === 'mqtts:';
  return {
    secure,
    host: url.hostname.replace(/^\[(.*)\]$/, '$1'),
    port: Number(url.port) || (secure ? 8883 : 1883),
    username: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    topic: decodeURIComponent(url.pathname.slice(1)),
  };
}

export type MqttMessage = { topic: string; payload: string; retain: boolean };

function connectPacket(clientId: string, username: string, password: string) {
  // Clean session
  let flags = 0x02;
  const fields = [utf8(clientId || `banviewr-${randomBytes(4).toString('hex')}`)];
  if (username) {
    flags |= 0x80;
    fields.push(utf8(username));
    if (password) {
      flags |= 0x40;
      fields.push(utf8(password));
    }
  }
  const header = Buffer.from([4, flags, KEEPALIVE_S >> 8, KEEPALIVE_S & 0xff]);
  return packet(0x10, Buffer.concat([utf8('MQTT'), header, ...fields]));
}

function publishPacket(m: MqttMessage, qos: 0 | 1, id: number) {
  const packetId = Buffer.from([id >> 8, id & 0xff]);
  const body = [utf8(m.topic), ...(qos === 1 ? [packetId] : []), Buffer.from(m.payload, 'utf8')];
  return packet(0x30 | (qos << 1) | (m.retain ? 1 : 0), Buffer.concat(body));
}

const CONNACK_ERRORS: Record<number, string> = {
  4: 'Refused: wrong credentials or not authorized',
  5: 'Refused: wrong credentials or not authorized',
};

// The messages go to the URL's broker, each to its own topic. The errors never hold the URL.
export function publishAll(target: string, messages: MqttMessage[], options: MqttOptions, timeoutMs: number) {
  const { secure, host, port, username, password } = parseMqttUrl(target);
  return new Promise<void>((resolve, reject) => {
    const socket = secure
      ? tlsConnect({
          host,
          port,
          // SNI takes a name, never an address
          servername: isIP(host) ? undefined : host,
          rejectUnauthorized: options.tls !== 'insecure',
          ca: options.tls === 'ca' && options.ca ? options.ca : undefined,
        })
      : tcpConnect({ host, port });
    let done = false;
    const fail = (reason: string) => {
      if (done) return;
      done = true;
      socket.destroy();
      reject(new Error(reason));
    };
    const finish = () => {
      done = true;
      socket.end(Buffer.from([0xe0, 0]), () => resolve());
    };
    socket.setTimeout(timeoutMs, () => fail('Timeout'));
    socket.on('error', (err: NodeJS.ErrnoException) => fail(err.code ?? 'Unreachable'));
    socket.on('close', () => fail('Connection closed'));
    socket.once(secure ? 'secureConnect' : 'connect', () =>
      socket.write(connectPacket(options.clientId, username, password)),
    );

    let buffer: Buffer = Buffer.alloc(0);
    let connected = false;
    // Packet ids still waiting for their PUBACK (QoS 1)
    const pending = new Set<number>();
    socket.on('data', (data: Buffer) => {
      const { packets, rest } = readPackets(Buffer.concat([buffer, data]));
      buffer = rest;
      // A broker only sends a few bytes here: a stream of junk is cut, not kept in memory
      if (buffer.length > MAX_PENDING) return fail('Not an MQTT broker');
      for (const p of packets) {
        if (!connected) {
          // CONNACK: 0x20, session flag, return code
          if (p.type !== 0x20 || p.body.length < 2) return fail('Not an MQTT broker');
          const code = p.body[1] ?? 0;
          if (code !== 0) return fail(CONNACK_ERRORS[code] ?? `Refused (code ${code})`);
          connected = true;
          messages.forEach((m, i) => {
            if (options.qos === 1) pending.add(i + 1);
            socket.write(publishPacket(m, options.qos, i + 1));
          });
          if (pending.size === 0) return finish();
        } else if (p.type === 0x40 && p.body.length >= 2) {
          pending.delete(p.body.readUInt16BE(0));
          if (pending.size === 0) return finish();
        }
      }
    });
  });
}

// A channel made before 0.49 has no options: QoS 0, as it always had
export const LEGACY_MQTT: MqttOptions = { ...MQTT_DEFAULTS, qos: 0 };

// One message to the URL's topic
export const publish = (target: string, message: string, timeoutMs: number, options: MqttOptions = LEGACY_MQTT) =>
  publishAll(
    target,
    [{ topic: parseMqttUrl(target).topic, payload: message, retain: options.retain }],
    options,
    timeoutMs,
  );
