# Notifications

**Admin, Notifications** sends new bans, manual actions and problems (a machine offline for 5 minutes, bans missing from the firewall, a firewall that cannot be read, blind jails, a blocklist or an agent update that fails, Cloudflare), once when they start and once when they end, to a webhook (JSON), Discord, Telegram or an MQTT broker. Each destination can be limited, with its **Settings** button:

- **Jails:** **Every jail** by default, those added later included; untick it to pick some (Check all, Uncheck all).
- **Hours:** only between two times, in the admin's time zone; the range can cross midnight (22:00 to 07:00). Outside it nothing is sent, and bans stay in the history.

The add form has a **Test** button for every kind: it sends a test message with the settings as typed and says whether the destination answers, before anything is saved (for MQTT: not retained, no Home Assistant entity). A saved destination has its own Test button in the list.

A generic webhook can be **signed**. BanviewR makes a secret, shows it once, and adds three headers to each request: `X-BanviewR-Event`, `X-BanviewR-Timestamp` (Unix seconds) and `X-BanviewR-Signature: sha256=<hex>`, the HMAC-SHA256 of `<timestamp>.<raw body>` with the secret. The receiver checks the signature on the raw body and refuses a timestamp more than a few minutes away from its clock, so a message caught on the way cannot be sent again. In Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function fromBanviewR(headers, rawBody, secret) {
  const timestamp = Number(headers['x-banviewr-timestamp']);
  if (!Number.isFinite(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const expected = `sha256=${createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex')}`;
  const given = String(headers['x-banviewr-signature'] ?? '');
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
```

**New secret** replaces it at once; **Stop signing** removes it. Discord, Telegram and MQTT have their own formats and are not signed.

**MQTT** (3.1.1, publish only, no extra dependency) takes the broker as separate fields: host, port, TLS (`mqtts`), username, password and topic; BanviewR keeps them as one `mqtt(s)://` URL, never sent back. Its options, changed later with **Filters**:

- **Delivery:** QoS 1 (each message acknowledged by the broker, the default) or QoS 0.
- **Retain:** the broker keeps the last event for a subscriber that arrives later (Home Assistant restarting).
- **Client ID:** empty, a new one per send; fixed, for the broker's ACL.
- **Certificate check** (TLS only): public authorities, your own CA (paste its PEM, for a home broker), or none (local network only: someone on the way could pose as the broker).
- **Home Assistant discovery:** a **Last ban** sensor appears on its own under the device "BanviewR <name>", its state the last banned address (jail, country, instance and count as attributes), published retained to `<topic>/last_ban`, its config to `homeassistant/sensor/banviewr_<id>/last_ban/config`.

The event itself goes to the topic as the same JSON as the generic webhook. Channels made before 0.50 keep QoS 0 until their options are saved.

---

[Back to the README](../README.md) · [All documentation](README.md)
