# BanviewR

<div align="center">

![BanviewR](https://img.shields.io/badge/BanviewR-0.8.0-111827?style=for-the-badge)
![Status](https://img.shields.io/badge/Status-BETA%2C%20active%20development-d97706?style=for-the-badge)
![React](https://img.shields.io/badge/React-19-111827?style=for-the-badge&logo=react&logoColor=38bdf8)
![Fastify](https://img.shields.io/badge/Fastify-5-111827?style=for-the-badge&logo=fastify&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-7-111827?style=for-the-badge&logo=typescript&logoColor=60a5fa)

**See and control fail2ban from your browser, on one machine or many: live bans, statistics, attack map and firewall audit, with an API and MCP server for scripts and AI agents.**

</div>

> [!WARNING]
> ## 🚧 BETA, in active development
>
> BanviewR is young and changes fast: features, screens and the API can still change between versions, and bugs are expected.
> It drives your firewall: try it on a test machine first, keep your own way into the server (console, out-of-band access), and read the [CHANGELOG](CHANGELOG.md) before each upgrade.
> Feedback and bug reports are welcome in [Issues](https://github.com/Erreur32/BanviewR/issues) and [Discussions](https://github.com/Erreur32/BanviewR/discussions).

---

## Philosophy

BanviewR drives the firewall of the machines it manages. Every design choice follows from that.

- **Private by design.** Your data stays on your machines, in a local SQLite database. No cloud, no account with us, no subscription, no telemetry. BanviewR contacts no third-party service by default: anything that has to reach outside (blocklist downloads, IP information, webhooks) stays off until you turn it on, and says what it sends and where.
- **Safe by default.** The server listens on loopback only, there is no default password, passwords are hashed with argon2id, and sessions and API tokens are stored as hashes only. A route that does not declare its access level is admin only: forgetting fails closed, not open.
- **Least privilege.** Three roles: `viewer` looks, `operator` also bans, unbans and drives jails, `admin` also manages the app. `read` tokens can look but never change anything, whether from the API or MCP, and a token can be limited to some fail2ban instances. Accounts and tokens are managed from a signed-in session only, never with a token.
- **The host's fail2ban comes first.** When fail2ban is already installed on a machine, BanviewR drives it and never starts its own. The embedded fail2ban is only offered where none exists, and the two never run at the same time.
- **One API for everyone.** The web UI, scripts and AI agents (MCP) use the same API, with the same permissions and the same audit log. Nothing is UI only.
- **Multi-instance from day one.** Every piece of data belongs to a fail2ban instance, even when there is only one, so several instances per machine and several machines need no rewrite.
- **Traceable.** Every change (ban, unban, jail, user, token) is written to an audit log: who, what, on which instance, when, from which IP, and whether it worked.
- **Explicit errors.** Every response has the same shape, errors carry a stable code (`VALIDATION`, `FORBIDDEN`, `LOCKED`...) and never leak internal details.
- **Typed end to end.** Each route declares one schema, shared by the server and the web app. Invalid input is rejected at the edge.
- **Light and self-contained.** One container, SQLite, no external database, no chart library: graphs are hand-written SVG.
- **Bilingual.** English and French UI.

## Status

v0.12: everything from v0.1 (instances, jails, ban and unban, history, map, notifications, firewall audit, blocklists, MCP, Docker), the embedded mode for machines without fail2ban and its lockout guards, accounts with roles, agents for remote machines (read-only unless the machine allows bans), one view across all instances, and a read-only mode. In daily use on a two-machine setup (central BanviewR plus one agent).
BanviewR is extracted from [LogviewR](https://github.com/Erreur32/LogviewR) v0.16.0, where the fail2ban part lived before.

## Features

- Dashboard in two modes: simple (a few big figures, alerts, health) or full (trends, threat levels, charts per jail, top addresses, countries and operators)
- Statistics: bans over time per jail, share of each jail, when the attacks hit (heatmap, 24 h clock), where they come from (map), a year day by day; every chart can switch format (bars, lines, donut, table...)
- Addresses: the ones that came back, ranked from low to critical, with first and last ban
- Live: running bans every 5 seconds, bans per minute over the last hour
- Jails: cards with bans now, 24 hour sparkline and settings (or a table), start/stop/reload
- Bans: current and historical bans, manual ban/unban, address page with local GeoIP
- Firewall audit: iptables, ipset and nftables rules set by fail2ban
- Blocklists: public IPv4 and IPv6 lists downloaded every 6 hours, blocking inbound, outbound or both, published container ports included (`DOCKER-USER`), and kept on disk so a restart without network still loads them; your own list per instance (one address, a pasted list or a text file, with a comment and an optional expiry), kept in BanviewR and put back on each start; the address page says which lists hold an address and adds or removes it in one click; the addresses of each list in a window with search (an address finds the network covering it); a **Firewall sets** view listing every ipset and nftables set of the machine, whoever made it (BanviewR, fail2ban, Docker, other), with its entries and the rules using it, read-only; a warning when ipset is missing on the machine
- Notifications (webhook, Discord, Telegram, MQTT) with filters per jail, active hours and signed webhooks, MCP server for AI agents
- Embedded mode: BanviewR runs its own fail2ban where none is installed, in the host firewall and Docker's `DOCKER-USER`
- Agents: the fail2ban of other machines in the same UI, through an agent that connects out to BanviewR, read-only unless that machine allows bans (see [Agent mode](#agent-mode))
- All instances: one view across every machine (dashboard, statistics, addresses, live), jails named `<instance>/<jail>`, an address banned on several machines shown once; the other pages list each instance in turn. A main instance, chosen by an admin, comes first and opens by default
- Multi-user auth with three roles (viewer, operator, admin), two-factor sign-in (TOTP) with recovery codes, password confirmation for sensitive changes, disabled accounts, session list, profile pictures, brute force protection, API tokens, audit log, English and French UI (see [Accounts](#accounts))
- Three color themes (steel blue by default, indigo, teal), picked in Preferences: one dominant color across surfaces, menu, buttons, charts and map, while red, orange and green keep their meaning
- Sidebar menu with foldable groups, badges for what waits (critical addresses, firewall issues, fresh bans), a compact icon rail, and Ctrl K to go to a page or an address

## Roadmap

Done:

- [x] **v0.1, extraction:** the fail2ban part of LogviewR, external mode (host fail2ban through its socket and `fail2ban.sqlite3`)
- [x] **v0.2, embedded mode:** the container runs `fail2ban-server` itself when no host fail2ban is found, behind the `EMBEDDED_ALLOWED` lock, in the host firewall and `DOCKER-USER` (see [Embedded mode](#embedded-mode))
- [x] **v0.3 to v0.5, accounts and navigation:** operator role, password confirmation, disabled accounts, sessions, profile pictures, foldable menu, Ctrl K search and menu badges
- [x] **v0.6, visuals:** jail cards, trends on Statistics, attack types per filter
- [x] **v0.7, embedded guardrails:** no ban of the admin's own address, `ignoreself`, warning and 10 minute trial before the embedded fail2ban filters for real
- [x] **v0.8, multi-host step 1:** read-only agents next to each remote fail2ban, connected out to the central BanviewR (see [Agent mode](#agent-mode))
- [x] **v0.9, multi-host step 2:** one view across all instances, and a main instance chosen by an admin
- [x] **v0.10, read-only mode:** `READ_ONLY=true` to look before letting BanviewR manage fail2ban
- [x] **v0.11, multi-host step 3:** ban, unban and jail actions through an agent, switched on from the agent's own machine (`AGENT_WRITE=true`), audited on both sides
- [x] **v0.12, two-factor sign-in:** TOTP with recovery codes, admin reset, command-line reset

Next:

- [x] **Blocklists:** your own list (by hand, pasted or imported, expiry), address check, MCP tools
- [x] **Blocklists:** IPv6, outbound traffic, `DOCKER-USER`, a local copy to start without network
- [x] **Notifications:** filters per jail, active hours, signed webhooks (HMAC)
- [x] **Security:** human approval for MCP write tools
- [x] **Configuration:** a page per jail (settings, allow list, unban all, filter test), config editor for the `.local` files of `jail.d` and `filter.d`
- [x] **Configuration through agents:** jail settings, filter test and config editor on remote instances, behind `AGENT_CONFIG` on the agent's machine
- [x] **Blocklists through agents:** every list on remote instances too, checked again on the agent's machine, behind `AGENT_BLOCKLISTS`
- [x] **Firewall sets:** the addresses of each list with search, and every ipset and nftables set of the machine, read-only
- [x] **Taken from LogviewR (part 1):** another tool's ipset copied into My list, bans in CDN, public DNS and crawler ranges flagged, allow list overview
- [x] **Diagnostics:** per instance, what BanviewR can reach (socket, database, log, firewall) and fail2ban settings worth a look, each with the line to fix it
- [x] **fail2ban's log (taken from LogviewR, part 2):** Log page with filters, attempts in progress with a gauge up to maxretry and a "ban imminent" badge, log lines on the address page
- [x] **Taken from LogviewR, part 3:** richer jail cards, repeat offenders and ban timeline on the address page, clickable stats legend, firewall audit with the command to fix each issue
- [x] **Map in points:** a dot per country (or per town with the optional DB-IP City database), bans of the last hour pulsing
- [x] **Taken from LogviewR, part 4:** ban a pasted list of addresses, ban from the address page (recidive first), incremental bans and usedns in the jail settings, fail2ban's log level
- [x] **Guided jail and filter creation:** a new jail (and its filter) from the Jails page, filter, log and ports of a jail from its page

## Stack

| Layer   | Tools                                                                                |
| ------- | ------------------------------------------------------------------------------------ |
| Server  | Fastify 5, zod (schemas shared with the web app), better-sqlite3 + Drizzle ORM, pino |
| Web     | React 19, Vite, TanStack Query, TanStack Router, Zustand, Tailwind 4, i18next        |
| Tooling | TypeScript, Biome, Vitest                                                            |

Layout: `server/` (API), `web/` (UI), `shared/` (schemas and types used by both).

## Install with Docker

External mode: BanviewR drives the fail2ban already installed on the machine (socket, database and configuration mounted from the host).

```bash
git clone https://github.com/Erreur32/BanviewR.git && cd BanviewR
docker compose up -d          # pulls ghcr.io/erreur32/banviewr:latest
# or build the image from this folder: docker compose up -d --build
```

Each release `vX.Y.Z` publishes the image for amd64 and arm64, tagged `X.Y.Z`, `X.Y` and `latest`. Pin a version in `docker-compose.yml` to upgrade only when you choose.

Then open `http://127.0.0.1:3025` on that machine and create the first admin account. The container uses the host network and listens on `127.0.0.1` only: put a reverse proxy with HTTPS in front of it to reach it from elsewhere, or set `HOST` in `docker-compose.yml` at your own risk. Data (database, GeoIP files) lives in `./data`.

Reverse proxy on another machine: set `HOST` to this machine's LAN address (not `0.0.0.0`) and `TRUST_PROXY` to the proxy's address, so BanviewR sees the real client addresses. The proxy must allow WebSocket upgrades if agents connect through it. The container health check follows `HOST`.

The container runs as root, because fail2ban's socket is root-only. Without `EMBEDDED_ALLOWED=true` it never starts a fail2ban server of its own.

### Jail settings

Each jail has its page (click its name on the Jails page): bans now and **Unban all**, `bantime`, `findtime` and `maxretry`, incremental bans (`bantime.increment`, `bantime.factor`, `bantime.maxtime`, shown when fail2ban knows them) and `usedns`, the allow list (`ignoreip`), and a filter test that runs pasted log lines through the jail's filter, or a failregex of your own, with `fail2ban-regex`. Settings and the allow list are for admins, the rest for operators too; every change goes to the audit log.

Changes apply at once through fail2ban's socket. To keep them when fail2ban reloads or restarts, BanviewR also writes them to its own drop-in, `jail.d/zz-banviewr.local`, read last by fail2ban; it never touches `jail.conf`, `jail.local` or your other files. Remove a line from the file, or the file, to go back to your own settings. Through an agent, see [Agent mode](#agent-mode) (`AGENT_CONFIG`).

**New jails** are created from the Jails page (**+ New jail**, admins): BanviewR writes `jail.d/<name>.local`, and `filter.d/<name>.local` for a new failregex, then fail2ban tests and reloads; a jail that does not start leaves nothing behind. The filter, log path and ports of a jail change on its page, in `jail.d/zz-banviewr.local`.

**fail2ban's log level** (`loglevel`) is chosen on the Log page, by an admin, and goes to the audit log. It is kept across fail2ban restarts only when `fail2ban.d` is writable (optional line in the compose files): BanviewR then writes `fail2ban.d/zz-banviewr.local`.

**Writable folders.** The default `docker-compose.yml` mounts `/etc/fail2ban` read-only, then `/etc/fail2ban/jail.d` and `/etc/fail2ban/filter.d` read-write on top of it, so these changes are kept. Without those two lines (or with `:ro` on them) everything still works, but a change made in BanviewR lasts only until fail2ban reloads or restarts, and the jail page says so. In [read-only mode](#read-only-mode-to-try-it-first), add `:ro` to both lines: BanviewR refuses every change anyway, and the folders stay closed even to the container.

### Config editor

**Configuration** in the menu (admins, in a signed-in session, never with an API token) lists fail2ban's files of the instance: `jail.conf`, `jail.local`, `jail.d/` and `filter.d/`. The `.conf` files and `jail.local` are shown read-only; your changes go in `.local` files of `jail.d` and `filter.d`, which fail2ban reads after them. Create one, edit it, or remove it (it is renamed `.removed-<time>` next to it, never deleted).

Each save asks your password again if your sign-in is not recent, then BanviewR:

1. checks the file: in `jail.d`, only keys that decide what gets banned (`enabled`, `filter`, `logpath`, `backend`, `maxretry`, `findtime`, `bantime` and `bantime.*` but `formula`, `ignoreip`, `ignoreself`, `usedns`, `logencoding`, `journalmatch`, `maxlines`, `maxmatches`, `mode`), with no shell character in their values; in `filter.d`, the `[INCLUDES]`, `[Definition]` and `[Init]` sections, includes of `filter.d` files only;
2. writes it, runs `fail2ban-client -t`, and for a filter loads it with `fail2ban-regex` (fail2ban's test does not compile regexes);
3. reloads fail2ban, and checks no running jail was lost.

fail2ban's client checks that each jail's log files exist when it reads the config, for this test and for any reload (starting a stopped jail too). The default compose files mount `/var/log` read-only for that; if a jail reads logs elsewhere (for example `/home/docker/nginx/logs`), mount that folder read-only at the same path too, or the page shows "Have not found any log file".

If any step fails, the old file is put back (and fail2ban reloaded again if it had read the new one), and the page shows fail2ban's error. Every save and removal goes to the audit log.

**Secrets.** API keys, passwords and tokens in jail files (`abuseipdb_apikey`, `smtp_password`, action parameters such as `abuseipdb[abuseipdb_apikey="..."]`) are shown as `********(hidden by BanviewR)`: they never leave the machine, through the web or an agent. A file holding one cannot be saved from the editor. Reading a file's content asks your password again too when your sign-in is not recent.

`action.d/` and the action keys of a jail (`action`, `banaction`, `ignorecommand`, `port`, `destemail`...) are left out on purpose: fail2ban runs actions as root, often through a shell with these values in the command, so editing them from the web would mean running anything on the machine. Change those on the machine itself.

A manual ban can also be shorter than the jail's `bantime` (10 minutes to 7 days): fail2ban has no per-ban length, so BanviewR unbans it on time. For longer, use **My list** on the Blocklists page with an expiry.

### Read-only mode, to try it first

Set `READ_ONLY: "true"` in `docker-compose.yml` to look without touching anything: jails, bans, history, statistics, map and firewall audit all work, but BanviewR never changes fail2ban or the firewall. Bans, unbans, jail start, stop and reload, blocklists and the embedded fail2ban are refused by the server, whoever asks (web UI, API, MCP or a background task), the MCP write tools are hidden, and the web UI hides those actions and says why. Accounts, API tokens and settings still work.

Switching to read-only removes nothing either: blocklist rules already in the firewall stay as they are, they are just no longer reloaded. Only the environment lifts it, never the web UI, so a stolen admin account cannot: remove the line and run `docker compose up -d` when you are ready to manage fail2ban with BanviewR. On a central, it also stops changes through its agents, whatever they allow (see [Agent mode](#agent-mode)).

The firewall audit reads the host firewall (`iptables-save`, `ipset list`, `nft list ruleset`), which needs the `NET_ADMIN` capability set in `docker-compose.yml`. That capability would also let the container change the host firewall; access to fail2ban's socket already allows as much, since fail2ban runs its actions as root. Blocklists use the same capability to write their ipsets (one per family, `bvr-bl-<id>` and `bvr-bl-<id>-6`) and their iptables and ip6tables rules on the host: `INPUT` drops what comes from a list, `OUTPUT` refuses what goes to it, and when Docker's `DOCKER-USER` chain exists the same rules go there too, since published container ports and containers' own traffic never pass through `INPUT` or `OUTPUT`. Each list has a direction (inbound, outbound or both), changed in one click; the rules move at once. Besides private ranges and signed-in users, a list never holds the machine's DNS servers, so outbound blocking cannot cut name resolution. The last download of each list is kept in `data/blocklists/` (compressed, readable by the container's user only): on start a list loads from it when it is less than 6 hours old, without asking its site, and from it as a last resort when the site does not answer, which the list then says. BanviewR finds out at each read whether ipset and nftables are there: a tool missing, or not allowed to run, is reported on the Blocklists page and in the audit rather than failing silently. Lists do not depend on fail2ban's setup: fail2ban's ban action (iptables, ipset or nftables) only concerns its own bans, BanviewR creates and loads its own sets. Remove `cap_add` to drop the audit and blocklists, the rest keeps working.

## Accounts

- **Roles:** `viewer` looks, `operator` also bans, unbans and drives jails, `admin` also manages the app.
- **Sensitive changes** (create, change or delete an account, create an API token) ask the admin's password again when it was last typed more than 10 minutes ago. They are refused to API tokens.
- **Passwords chosen by an admin** (new account, reset) must be replaced at the first sign-in; nothing else works until then.
- **Disabling** an account signs it out, revokes the tokens it created, and refuses its sign-in until an admin enables it again. Nobody can disable or demote their own account, nor the last enabled admin.
- **Sessions:** each user sees the browsers signed in to their account in Preferences, and signs out the ones they do not recognise.
- **Two-factor sign-in:** each user can turn it on in Preferences: scan the QR code with an authenticator app (Aegis, Google Authenticator, Bitwarden...), type a first code, and keep the ten recovery codes shown once. After that, signing in asks the password, then a 6 digit code (or a recovery code, each usable once). Wrong codes count like wrong passwords for the lockout, a code works only once, other sessions are signed out when it is turned on, and turning it off or getting new recovery codes needs a code. The QR code is drawn by BanviewR itself: the secret never leaves the server. An admin can remove it from someone else's account (lost phone and recovery codes); API tokens do not use it.
- **Forgotten password:** there is no mail to send a link. Whoever has a shell on the server sets a one-time password, printed once, to be replaced at the next sign-in. It also turns two-factor sign-in off, the way back in for an admin who lost both phone and recovery codes:

```bash
docker exec -it banviewr node --import tsx server/cli.ts reset-password <username>
```

## Agent mode

Shows the fail2ban of another machine in this BanviewR, next to the local one. A small agent (the same image) runs on that machine and connects to this server by itself, over an encrypted WebSocket: nothing listens on the agent's side, there is no port to open there.

1. On this server, Instances, **Add an agent**: give the machine a name. You get a one-time code, valid 15 minutes, inside a ready `docker-compose.yml` (the same as [`docker-compose.agent.yml`](docker-compose.agent.yml)).
2. On the other machine, save that file in a folder and run `docker compose up -d`.
3. The instance shows as online within seconds: jails, current bans, history, statistics and firewall audit, as for a local instance.

With several instances, the sidebar picker adds **All instances**, and labels each one _this server_ (the machine BanviewR runs on) or _agent_. On the Instances page an admin can make one instance the **main** one, typically the fail2ban that guards the network: it is listed first and the app opens on it.

How it is kept safe:

- **Read-only by default.** The agent answers reads (jails, bans, history, configuration, firewall). Ban, unban and jail start, stop or reload are refused, by the server before anything is sent and by the agent itself.
- **Changes decided on the agent's machine.** Set `AGENT_WRITE: "true"` in the agent's `docker-compose.yml` (a commented line is there) and run `docker compose up -d`: the agent then accepts bans, unbans and jail actions, the Instances page says so. The central cannot turn it on. Each change is written in the central's audit log (who, from where) and in the agent's own log with who asked (`docker logs banviewr-agent`). The agent checks every target again, so no network wide enough to cut the machine off. `READ_ONLY=true` on either side wins.
- **Config through an agent, a second switch.** Jail settings can be read through any agent (0.17.0 or later). Reading fail2ban's files, changing jail settings and editing `.local` files also need `AGENT_CONFIG: "true"` on the agent's machine (plus `AGENT_WRITE` for changes, and the two commented `jail.d` and `filter.d` volumes to keep them). The agent itself refuses these calls without it, and checks every file again (allowed keys, no action, no path) whatever the central sends: a central taken over cannot go further than this machine allows. Secrets are masked before they leave the machine. `AGENT_CONFIG: "read"` (0.23.0 or later) shows the files and jail settings only: no change, even with `AGENT_WRITE`, refused by the agent itself. An older agent is told to update.
- **Blocklists through an agent, a third switch.** With `AGENT_BLOCKLISTS: "true"` next to `AGENT_WRITE` (0.22.0 or later), the Blocklists page of that instance works as for a local one: lists are downloaded and checked on this server, then sent to the agent in chunks and swapped in whole into its firewall (ipsets `bvr-ag-<id>`, rules in INPUT, OUTPUT and DOCKER-USER as chosen). The agent checks every entry again against its own machine: its LAN, its DNS servers and the central's address are never blocked. It only ever touches its own `bvr-ag-*` sets, so a central on the same machine keeps its lists. When the agent comes back (restart, reboot, network cut), its lists are loaded again and the ones removed meanwhile go. Turned off, or the agent refused by the central (instance removed), the agent removes its lists rather than leave them unmaintained.
- **fail2ban's log through an agent, a fourth switch.** With `AGENT_LOGS: "true"` (0.28.0 or later) and `/var/log` mounted read-only, the central reads fail2ban's own log on that machine: the Log page, the Attempts tab of the Jails page and the log lines of an address. Off by default: the log names addresses, and some filters' lines user names. The agent filters the lines there and sends at most one page at a time.
- **One secret per agent.** The code is traded once for the agent's own secret, kept in its `./data/agent-secret` (mode 600). The server only stores hashes of both. A new code from the Instances page enrols the agent again and cuts off the old secret; removing the instance cuts it off too.
- **HTTPS only.** The agent refuses an `http://` address unless `AGENT_ALLOW_INSECURE=true` (tests on a trusted LAN). A self-signed central: mount its certificate and set `NODE_EXTRA_CA_CERTS=/data/central-ca.pem`. Behind a reverse proxy, turn on its WebSocket support for `/api/agents/connect`.
- **Checked both ways.** Every message is validated on both sides, answers that do not match the expected shape are refused, a silent link is dropped after one missed ping and the agent reconnects on its own.

## Embedded mode

For a machine **without** fail2ban: BanviewR runs its own `fail2ban-server` inside its container and bans in the host firewall. Never use it next to a host fail2ban (their firewall rules would clash): BanviewR refuses to start it when it finds one, and stops it if one shows up.

```bash
docker compose -f docker-compose.embedded.yml up -d
```

Then open `http://127.0.0.1:3025`, create the first admin and start the embedded fail2ban from the Instances page (it never starts on its own the first time; once started it comes back with the container). What the compose file sets, and why:

| Setting                                  | Why                                                                                              |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `network_mode: host`                     | bans must land in the host firewall, and BanviewR sees the real client addresses                 |
| `cap_add: NET_ADMIN, NET_RAW`            | fail2ban's actions change the firewall                                                           |
| `EMBEDDED_ALLOWED=true`                  | the lock: without it the embedded fail2ban never starts (and never outside a container)          |
| `./data:/data`                           | BanviewR's database, and the embedded fail2ban's config, socket and database in `data/fail2ban/` |
| `/var/log:/var/log:ro`                   | logs the jails read, the systemd journal (`/var/log/journal`) included                           |
| `/etc/machine-id`, `/etc/localtime` (ro) | the journal reader finds the host's journal, syslog dates read in local time                     |
| `/var/run/fail2ban:/var/run/fail2ban:ro` | a host fail2ban that appears opens its socket there: BanviewR then stops its own                 |

**Lockout guards.** The embedded fail2ban changes the firewall of the machine it runs on, so a start is made to undo itself:

- A window lists what happens first: VM or bare metal (CPU flags and DMI names), whether the container really shares the host network (without it, bans only apply to the container), what is never banned, and the way back (`docker stop banviewr`: fail2ban removes its rules when it stops). The password must have been typed in the last 10 minutes.
- Every start from the UI is a 10 minute trial. Confirm it from the Instances page, or the embedded fail2ban stops on its own and removes its rules. A container restart during the trial leaves it off; only a confirmed start comes back with the container.
- Never banned: loopback, private ranges, CGNAT (Tailscale), the Docker networks, the machine's own addresses (`ignoreself`) and the public address of the admin who started it, as BanviewR sees it (behind a reverse proxy, set `TRUST_PROXY` or the proxy's address is seen instead).
- In both modes nobody can ban the address they are using, and MCP agents cannot ban private addresses or those of signed-in users.

**Jails.** Put them in `data/fail2ban/etc/jail.d/*.local`, then restart the embedded fail2ban from the Instances page. The stock `jail.conf`, filters and actions come from the image. No jail is enabled by default: Debian's `defaults-debian.conf` is not used. On Debian 12 and later, sshd logs to the journal only:

```ini
[sshd]
enabled = true
backend = systemd
journalmatch = _SYSTEMD_UNIT=ssh.service + _COMM=sshd
```

A volatile journal (`/run/log/journal`, no `/var/log/journal` folder) is not mounted: add `/run/log/journal:/run/log/journal:ro` if the host has no persistent journal.

**Never banned.** Loopback, private and link-local ranges, CGNAT (Tailscale) and the Docker bridge networks up at start are written to `ignoreip` in `jail.d/00-banviewr.local`. A jail that sets its own `ignoreip` replaces that list in fail2ban: BanviewR adds the missing ranges back to every running jail on start, after each jail action from BanviewR, and every minute (`fail2ban-client set <jail> addignoreip`); a jail reloaded outside BanviewR runs up to a minute on its own list.

**Firewall backend.** On each start BanviewR checks which firewall the host uses, from where Docker's rules are: iptables with the nf_tables backend (`iptables-nft`, Debian's default), `iptables-legacy`, or nftables alone. The embedded fail2ban then writes to the same one (its iptables commands call `iptables-legacy` on a legacy host; `banaction = nftables` on a pure nftables host). The Instances page shows what was found.

**Published container ports.** Traffic to a published Docker port goes through `FORWARD`, not `INPUT`, so a ban in `INPUT` alone does not stop it. When Docker's `DOCKER-USER` chain exists, every jail gets a second action, `banviewr-docker-user` (fail2ban's `iptables-allports` on `DOCKER-USER`, chain `f2b-<jail>-du`, written to `action.d/`), on all ports: after Docker's DNAT the port seen there is the container's, not the published one. Both are set in `jail.d/00-banviewr.conf`, which your `jail.local` or `jail.d/*.local` can override. A jail with its own `action =` list adds `%(action_docker)s` to keep it. No other chain is touched.

**Host fail2ban detection.** Inside the container BanviewR sees the host's fail2ban through its socket only (the process and systemd checks cannot see the host). A host fail2ban that starts later is found within a minute; the embedded one stops, stays off, and a notification goes to the destinations that send manual actions. The host's systemd removes and recreates `/run/fail2ban` when its fail2ban stops and starts, which the container's mount no longer follows: BanviewR treats that replaced folder as a host fail2ban too. After removing a host fail2ban, restart the container to check again. A host fail2ban that is installed but never started is not seen.

Limits: IPv6 bans reach `DOCKER-USER` only when Docker manages ip6tables; otherwise they skip it and stay in `INPUT`. Docker's own nftables firewall backend has no `DOCKER-USER` chain.

## Development

Requirements: Node.js 22+.

```bash
npm install
cp .env.example .env     # optional, defaults below
npm run dev
```

| Service          | Address                                | Reload                           |
| ---------------- | -------------------------------------- | -------------------------------- |
| Web (Vite)       | `http://<host>:5185`, all interfaces   | HMR, no page reload              |
| Server (Fastify) | `http://127.0.0.1:3025`, loopback only | restarts on change (`tsx watch`) |

The web dev server proxies `/api` to the server, so only port 5185 needs to be reachable.

| Variable           | Default                              | Use                                                            |
| ------------------ | ------------------------------------ | -------------------------------------------------------------- |
| `PORT`             | `3025`                               | Server port                                                    |
| `HOST`             | `127.0.0.1`                          | Server bind address                                            |
| `VITE_PORT`        | `5185`                               | Web dev server port                                            |
| `TRUST_PROXY`      | `loopback`                           | Proxies trusted for `X-Forwarded-*` headers (client IP, HTTPS) |
| `DATA_DIR`         | `./data`                             | SQLite database (`banviewr.db`)                                |
| `F2B_SOCKET`       | `/var/run/fail2ban/fail2ban.sock`    | Local fail2ban socket, seeds the first host                    |
| `F2B_DB`           | `/var/lib/fail2ban/fail2ban.sqlite3` | Local fail2ban database, seeds the first host                  |
| `F2B_CONF`         | `/etc/fail2ban`                      | Local fail2ban configuration folder, seeds the first host      |
| `F2B_CLIENT`       | `fail2ban-client`                    | Client command used to reach every instance                    |
| `EMBEDDED_ALLOWED` | `false`                              | Allows the embedded fail2ban (only ever inside a container)    |
| `MCP_WRITE`        | `false`                              | Shows the MCP write tools (ban, unban, jail actions)           |
| `READ_ONLY`        | `false`                              | Look only: nothing changes fail2ban or the firewall            |
| `BAN_HISTORY_DAYS` | `365`                                | Days of ban history kept, `0` keeps it forever                 |

### Embedded mode in development

The embedded fail2ban only starts inside a container (`/.dockerenv`) with `EMBEDDED_ALLOWED=true`, and never next to a host fail2ban. Never run fail2ban on the development machine itself: use the dev container, which has its own network namespace (`NET_ADMIN` and `NET_RAW`, no host network), so its bans and firewall rules stay inside it.

```bash
npm run dev:embedded -- start   # BanviewR from this checkout, embedded mode allowed, on 127.0.0.1:3027
npm run dev:embedded -- logs
npm run dev:embedded -- stop    # removes the container, data-dev/ is kept
```

Its config and fail2ban database live in `data-dev/fail2ban/`, mounted at the same path inside the container. Start the embedded fail2ban from the Instances page or with `POST /api/embedded/start` (a trial: confirm it with `POST /api/embedded/confirm` within 10 minutes); a `manual` jail is added for ban tests. The page served on 3027 is the image's build: for the current UI, run `PORT=3027 VITE_PORT=5186 npx vite`.

The development machine has no `fail2ban-client`. A dev server on the host can still drive that fail2ban with `F2B_CLIENT=./scripts/dev-f2b-client.sh`, which runs the container's client through `docker exec`, and `F2B_SOCKET`, `F2B_DB`, `F2B_CONF` pointing into `data-dev/fail2ban/`.

Other commands:

```bash
npm run test:run   # Vitest, single run
npm run lint       # Biome lint + format check
npm run db:generate  # Create a migration after editing server/db/schema.ts
npx tsc            # Type check
```

## Notifications

**Admin, Notifications** sends new bans and manual actions to a webhook (JSON), Discord, Telegram or an MQTT broker. Each destination can be limited, with its **Filters** button:

- **Jails:** only the bans and actions of the ticked jails (none ticked: every jail).
- **Hours:** only between two times, in the admin's time zone; the range can cross midnight (22:00 to 07:00). Outside it nothing is sent, and bans stay in the history.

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

## API access

The web UI uses a session cookie. Scripts and AI agents use an API token created by an admin in the UI:

```bash
curl -H "Authorization: Bearer bvr_..." http://127.0.0.1:3025/api/auth/status
```

Tokens carry scopes (`read`, `write`, `admin`) and can be limited to some fail2ban instances.

The global view has its own read routes, with the same answers as their per-instance twins and each row tagged with its `hostId`: `GET /api/all/stats`, `/api/all/history`, `/api/all/threats`, `/api/all/bans` and `/api/all/jails`. They cover the instances the caller may see; the live ones (`bans`, `jails`) list in `unreachable` the instances that did not answer.

## MCP

AI agents reach BanviewR with an API token, with the same scopes, instance limits and audit log as the API.

- **HTTP:** `POST /api/mcp` (Streamable HTTP, stateless), header `Authorization: Bearer <token>`
- **stdio:** `BANVIEWR_TOKEN=<token> npx tsx server/mcp/stdio.ts`, from the BanviewR folder with the same environment as the server

Read tools (`read` scope): `list_instances`, `list_jails`, `active_bans`, `ban_history`, `ban_stats`, `active_threats`, `firewall_audit`, `firewall_sets`, `firewall_set_entries`, `blocklist_check`, `fail2ban_log`, `attempts`, and the `banviewr://threats` resource.

Admin tool (`admin` scope): `diagnostics` (fail2ban reachable, database and log readable, history length, growing bans, recidive, firewall tools).

Write tools (`write` scope): `ban`, `unban`, `jail_action`, `block` (adds to the instance's own blocklist), `approval_status`. They are hidden unless `MCP_WRITE=true`. An agent cannot ban private, local or link-local addresses, nor an address a user is signed in from; these refusals go to the audit log. By default a change asked through MCP does not run: it waits on the **Approvals** page (menu badge, and a notification on the channels set for actions) for a person to accept or refuse it, and expires after 15 minutes. Accepted, it runs as that person, with the same checks, and the audit log keeps the request, the decision and the change. The model can pass a `reason`, shown quoted as its own words, and follow its request with `approval_status`. Only a signed-in person can decide, never a token. A token created with "Run without approval" skips this step: keep it for a trusted script.

## Privacy

BanviewR is self-hosted and local only. There is no cloud service behind it, no subscription and no telemetry. Banned addresses, logs, accounts and the audit log never leave your machines unless you enable a feature that sends them: notifications go only to the webhook, Discord, Telegram or MQTT destinations an admin creates, and carry the banned address, its country, the jail and the instance name. Country and operator of an address come from local GeoIP databases; the DB-IP download is optional, started by hand (the larger city database for map points only on its own click), and can update itself once a month if an admin ticks **Update automatically** (off by default; DB-IP is only asked when a newer database is out, at most once a week, and a MaxMind database put there by hand is never replaced). Blocklists an admin turns on are downloaded from their URL then and every 6 hours (a restart reuses a recent copy kept on disk): the site serving a list sees your server's address, nothing else is sent. Neither carries ban data. Ban history (addresses, jails, dates) is copied to BanviewR's local database and kept 365 days by default (`BAN_HISTORY_DAYS`), or until the instance is removed.

## Security note

BanviewR drives the host firewall through fail2ban. Keep the server bound to loopback and put the UI behind a reverse proxy with authentication when it is exposed.
