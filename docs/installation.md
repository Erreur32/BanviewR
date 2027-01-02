# Installation

The default `docker-compose.yml` runs in **external mode**: BanviewR drives the fail2ban already installed on the machine (socket, database and configuration mounted from the host).

```bash
git clone https://github.com/Erreur32/BanviewR.git && cd BanviewR
docker compose up -d          # pulls ghcr.io/erreur32/banviewr:latest
# or build the image from this folder: docker compose up -d --build
```

Each release `vX.Y.Z` publishes the image for amd64 and arm64, tagged `X.Y.Z`, `X.Y` and `latest`. `latest` and `X.Y` move only once the whole release build has passed, never on a merge. Pin a version in `docker-compose.yml` to upgrade only when you choose.

Data lives in `./data`: the database, GeoIP files, blocklist copies, `secret.key` (opens the two-factor secrets) and `agent-tls` (the certificate pinned agents trust). **Back up the whole folder**, not only `banviewr.db`: without `secret.key`, two-factor codes no longer work. Keep that copy private: it holds the key next to what it opens.

The container runs as root, because fail2ban's socket is root-only. Without `EMBEDDED_ALLOWED=true` it never starts a fail2ban server of its own.

## Reaching BanviewR

By default BanviewR answers on `127.0.0.1:3025` of its machine only. Pick one way to reach it, from the safest:

1. **A VPN** (WireGuard, Tailscale, OpenVPN...): recommended for any access from outside your network. Combine it with one of the next two.
2. **A reverse proxy with HTTPS** on your network (Nginx Proxy Manager, Caddy, Traefik...): keep `HOST` on `127.0.0.1` if the proxy runs on the same machine. Reverse proxy on another machine: set `HOST` to this machine's LAN address (not `0.0.0.0`) and `TRUST_PROXY` to the proxy's address, so BanviewR sees the real client addresses. The proxy must allow WebSocket upgrades if agents connect through it. The container health check follows `HOST`.
3. **An SSH tunnel** for occasional use: `ssh -L 3025:127.0.0.1:3025 <server>`, then `http://127.0.0.1:3025`.

### Behind a reverse proxy: `TRUST_PROXY`

BanviewR only believes the client address a proxy gives (`X-Forwarded-For`) when that proxy is trusted. Only a proxy on the same machine is trusted by default (`loopback`). For a proxy on another machine, give its address:

```yaml
TRUST_PROXY: 192.168.1.10
```

Without it, every visitor and every script seems to come from the proxy. Then:

- an API token with **allowed addresses** is refused from the address you allowed, and would work for anyone behind the proxy if you allowed the proxy's address instead;
- the audit log, the sessions and the sign-in lockout show or count the proxy, not the real client.

Trust your proxy's address only, never a whole network: whoever is trusted can claim any address. To check, sign in through the proxy and look at the address of your sign-in in the audit log: it must be your computer's.

Avoid publishing BanviewR directly on the internet. If you have to, restrict the proxy to known addresses and turn on two-factor sign-in for every account.

**Links from other tools.** Every page has its own address (`/config`, `/stats`, `/firewall`, `/hosts/<id>/ips/<ip>`, `/hosts/<id>/jails/<jail>`...), so a dashboard or a log viewer can link straight to it. Without a session, BanviewR asks you to sign in, then opens the page that was asked for.

## Read-only mode, to try it first

Set `READ_ONLY: "true"` in `docker-compose.yml` to look without touching anything: jails, bans, history, statistics, map and firewall audit all work, but BanviewR never changes fail2ban or the firewall. Bans, unbans, jail start, stop and reload, blocklists and the embedded fail2ban are refused by the server, whoever asks (web UI, API, MCP or a background task), the MCP write tools are hidden, and the web UI hides those actions and says why. Accounts, API tokens and settings still work.

Switching to read-only removes nothing either: blocklist rules already in the firewall stay as they are, they are just no longer reloaded. Only the environment lifts it, never the web UI, so a stolen admin account cannot: remove the line and run `docker compose up -d` when you are ready to manage fail2ban with BanviewR. On a central, it also stops changes through its agents, whatever they allow (see [Agent mode](agents.md)).

## Settings (environment variables)

Set in `docker-compose.yml` (or in `.env` for development). [`.env.example`](../.env.example) lists them all.

| Variable           | Default                              | Use                                                            |
| ------------------ | ------------------------------------ | -------------------------------------------------------------- |
| `PORT`             | `3025`                               | Server port                                                    |
| `HOST`             | `127.0.0.1`                          | Server bind address                                            |
| `VITE_PORT`        | `5185`                               | Web dev server port                                            |
| `TRUST_PROXY`      | `loopback`                           | Proxies trusted for `X-Forwarded-*` headers (client IP, HTTPS) |
| `DATA_DIR`         | `./data`                             | Database (`banviewr.db`), `secret.key` and other app data      |
| `F2B_SOCKET`       | `/var/run/fail2ban/fail2ban.sock`    | Local fail2ban socket, seeds the first host                    |
| `F2B_DB`           | `/var/lib/fail2ban/fail2ban.sqlite3` | Local fail2ban database, seeds the first host                  |
| `F2B_CONF`         | `/etc/fail2ban`                      | Local fail2ban configuration folder, seeds the first host      |
| `F2B_CLIENT`       | `fail2ban-client`                    | Client command used to reach every instance                    |
| `EMBEDDED_ALLOWED` | `false`                              | Allows the embedded fail2ban (only ever inside a container)    |
| `MCP_WRITE`        | `false`                              | Shows the MCP write tools (ban, unban, jail actions)           |
| `READ_ONLY`        | `false`                              | Look only: nothing changes fail2ban or the firewall            |
| `BAN_HISTORY_DAYS` | `365`                                | Days of ban history kept, `0` keeps it forever                 |
| `AGENT_TLS_PORT`   | none                                 | HTTPS port for agents that reach this server by IP             |

---

[Back to the README](../README.md) · [All documentation](README.md)
