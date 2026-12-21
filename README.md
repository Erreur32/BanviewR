<div align="center">

# BanviewR

**A complete web interface to manage fail2ban, in a single Docker container.**

Jails, bans, statistics, attack map, firewall audit and blocklists, for one server or several.
Built security first: local use by default, two-factor sign-in, roles and a full audit log.

[![Release](https://img.shields.io/github/v/release/Erreur32/BanviewR?style=for-the-badge&color=2f6fe0)](https://github.com/Erreur32/BanviewR/releases)
[![Docker image](https://img.shields.io/badge/ghcr.io-erreur32%2Fbanviewr-2f6fe0?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/Erreur32/BanviewR/pkgs/container/banviewr)
![Platforms](https://img.shields.io/badge/amd64%20%7C%20arm64-111827?style=for-the-badge)
[![License](https://img.shields.io/github/license/Erreur32/BanviewR?style=for-the-badge&color=111827)](LICENSE)

[Features](#features) · [Security](#security-first) · [Quick start](#quick-start) · [Documentation](#documentation) · [Changelog](CHANGELOG.md)

</div>

---

## What is BanviewR?

[fail2ban](https://github.com/fail2ban/fail2ban) protects a server by banning the addresses that attack it, but it is driven from the command line and its data is scattered across a socket, a database, logs and configuration files. BanviewR brings all of it into one web interface:

- **See** what fail2ban does: who is banned, by which jail, from where, how often they come back, and what the firewall really holds.
- **Act** on it: ban and unban, start and stop jails, tune their settings, create new jails and filters, load blocklists, with every change checked by fail2ban before it applies.
- **Scale** it: follow the fail2ban of several machines from one place, through small agents that connect out to BanviewR.

It runs as one Docker container next to the fail2ban already installed on the machine. Where there is none, it can run its own.

> [!WARNING]
> **A young project, in active development.** Screens and the API can still change between versions. BanviewR drives your firewall: try it in [read-only mode](#read-only-mode-to-try-it-first) or on a test machine first, keep another way into the server (console, out-of-band access), and read the [CHANGELOG](CHANGELOG.md) before each upgrade. Bug reports and ideas are welcome in [Issues](https://github.com/Erreur32/BanviewR/issues) and [Discussions](https://github.com/Erreur32/BanviewR/discussions).

## Features

**Monitoring**

- **Dashboard** in two modes: simple (key figures, alerts, health) or full (trends, threat levels, charts per jail, top addresses, countries and operators)
- **Live view**: running bans every 5 seconds, bans per minute over the last hour, and the site each ban was about
- **Statistics**: bans over time per jail, share of each jail, heatmap and 24 hour clock, a year day by day, every chart switchable (bars, lines, donut, table)
- **Most attacked domains**: the sites the bans were about, with their jails, addresses and the paths most tried, read locally from the log lines fail2ban keeps with each ban (Nginx Proxy Manager, Apache vhost, nginx with the host before the request); the same site shows on the Live and Log pages
- **Attack map** by country, or in points (per town with the optional DB-IP City database), with the bans of the last hour pulsing
- **Addresses**: repeat offenders ranked from low to critical, and a page per address with its ban timeline, log lines, local GeoIP and the blocklists holding it
- **fail2ban's log** with filters, and attempts in progress with a gauge up to `maxretry`

**Management**

- **Jails**: cards or table, start, stop, reload, unban all, a page per jail with its settings (`bantime`, `findtime`, `maxretry`, incremental bans, `usedns`), allow list and a filter tester
- **Bans**: manual ban and unban, a pasted list of addresses at once, bans shorter than the jail's `bantime`
- **Guided jail creation**: a new jail and its filter from a form, tested by fail2ban, removed again if it does not start
- **Config editor** for the `.local` files of `jail.d` and `filter.d`, each save tested, reloaded and rolled back on error, secrets masked
- **Diagnostics** per instance: what BanviewR can reach and which fail2ban settings deserve a look, with the line to fix each, and whether each jail's filter still matches its log (a jail gone blind after an upgrade is notified)

**Firewall**

- **Firewall audit** of the iptables, ipset and nftables rules set by fail2ban, with the command to fix each issue
- **Firewall alignment** per machine: one engine (no iptables-legacy next to nftables), one way to ban for every jail, firewalld or ufw used rather than bypassed, no fail2ban chain or set left behind, Docker's published ports; checked hourly, notified when it changes
- **Blocklists**: public IPv4 and IPv6 lists refreshed every 6 hours, inbound, outbound or both, published Docker ports included (`DOCKER-USER`); your own list with comments and expiry
- **Firewall sets**: every ipset and nftables set of the machine, whoever made it, with its entries and the rules using it

**Several machines**

- **Agents** show the fail2ban of other machines in the same interface; nothing to open on their side, read-only unless the machine itself allows more
- **All instances** in one view (dashboard, statistics, addresses, live), with a main instance chosen by an admin, and **Ban everywhere** from an address's page
- **Embedded mode** for machines without fail2ban

**Automation**

- **Cloudflare**: bans also sent to your Cloudflare account, for sites behind its proxy, and a check that each site logs its visitors' own address
- **Notifications** to a webhook (optionally signed with HMAC), Discord, Telegram or MQTT, filtered per jail and by hours
- **REST API** with an OpenAPI description at `/api/docs/`, and scoped API tokens
- **MCP server** for AI agents, with human approval of every change by default

**Interface**

- English and French, four color themes (steel blue, indigo, teal, graphite gray), each with its own chart palette, a foldable sidebar with badges for what waits, Ctrl K to jump to a page or an address

## Security first

BanviewR drives the firewall of the machines it manages, so it is designed to be hard to misuse.

- **Local use first.** The server listens on `127.0.0.1` only. It is meant to be used from your own network. **To reach it from outside, use a VPN** (WireGuard, Tailscale, OpenVPN...) rather than publishing it on the internet. If you must publish it, put it behind a reverse proxy with HTTPS and an IP allow list.
- **Two-factor sign-in.** TOTP with any authenticator app, recovery codes shown once, the QR code drawn by BanviewR itself so the secret never leaves the server. Turn it on for every account.
- **No default password.** The first admin is created on first visit; passwords are hashed with argon2id, sessions and API tokens stored as hashes only, repeated failures lock the sign-in from that address, or from its whole `/64` for IPv6 (a stranger's wrong passwords never keep the owner out). Changing your password can revoke the API tokens you created, in case the old one leaked.
- **Least privilege.** Three roles (`viewer`, `operator`, `admin`), API tokens with `read`, `write` or `admin` scope and an optional limit to some instances. Sensitive changes ask the password again; accounts and tokens are managed from a signed-in session only.
- **Everything is traced.** Each change (ban, unban, jail, configuration, user, token) goes to the audit log: who, what, on which instance, when, from which address, and whether it worked.
- **Fails closed.** A route without a declared access level is admin only; input is validated against a schema at the edge; errors never leak internal details.
- **Read-only mode** (`READ_ONLY=true`) to look before letting BanviewR change anything, which only the server's environment can lift, never the web interface.
- **Remote machines decide for themselves.** An agent is read-only by default; bans, configuration, blocklists and logs each need their own switch on the agent's machine, and the agent checks every request again.
- **Private.** No cloud, no account with us, no telemetry. Nothing reaches a third party unless an admin turns it on (see [Privacy](#privacy)).

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Quick start

On a machine where fail2ban is installed, with Docker:

```bash
git clone https://github.com/Erreur32/BanviewR.git && cd BanviewR
docker compose up -d
```

Open `http://127.0.0.1:3025` on that machine (or through an SSH tunnel: `ssh -L 3025:127.0.0.1:3025 <server>`), create the first admin account, then turn on two-factor sign-in in **Preferences**.

Next steps: [reach it from your network](#reaching-banviewr), [add other machines](#agent-mode), or [try it read-only first](#read-only-mode-to-try-it-first).

## Documentation

- [Installation](#installation)
- [Managing fail2ban](#managing-fail2ban)
- [Accounts](#accounts)
- [Agent mode](#agent-mode) (several machines)
- [Embedded mode](#embedded-mode) (machines without fail2ban)
- [Notifications](#notifications)
- [Cloudflare](#cloudflare)
- [API access](#api-access) and [MCP](#mcp)
- [Privacy](#privacy)
- [Design principles](#design-principles)
- [Roadmap](#roadmap)
- [Development](#development)

## Installation

The default `docker-compose.yml` runs in **external mode**: BanviewR drives the fail2ban already installed on the machine (socket, database and configuration mounted from the host).

```bash
git clone https://github.com/Erreur32/BanviewR.git && cd BanviewR
docker compose up -d          # pulls ghcr.io/erreur32/banviewr:latest
# or build the image from this folder: docker compose up -d --build
```

Each release `vX.Y.Z` publishes the image for amd64 and arm64, tagged `X.Y.Z`, `X.Y` and `latest`. Pin a version in `docker-compose.yml` to upgrade only when you choose.

Data lives in `./data`: the database, GeoIP files, blocklist copies, `secret.key` (opens the two-factor secrets) and `agent-tls` (the certificate pinned agents trust). **Back up the whole folder**, not only `banviewr.db`: without `secret.key`, two-factor codes no longer work. Keep that copy private: it holds the key next to what it opens.

The container runs as root, because fail2ban's socket is root-only. Without `EMBEDDED_ALLOWED=true` it never starts a fail2ban server of its own.

### Reaching BanviewR

By default BanviewR answers on `127.0.0.1:3025` of its machine only. Pick one way to reach it, from the safest:

1. **A VPN** (WireGuard, Tailscale, OpenVPN...): recommended for any access from outside your network. Combine it with one of the next two.
2. **A reverse proxy with HTTPS** on your network (Nginx Proxy Manager, Caddy, Traefik...): keep `HOST` on `127.0.0.1` if the proxy runs on the same machine. Reverse proxy on another machine: set `HOST` to this machine's LAN address (not `0.0.0.0`) and `TRUST_PROXY` to the proxy's address, so BanviewR sees the real client addresses. The proxy must allow WebSocket upgrades if agents connect through it. The container health check follows `HOST`.
3. **An SSH tunnel** for occasional use: `ssh -L 3025:127.0.0.1:3025 <server>`, then `http://127.0.0.1:3025`.

Avoid publishing BanviewR directly on the internet. If you have to, restrict the proxy to known addresses and turn on two-factor sign-in for every account.

**Links from other tools.** Every page has its own address (`/config`, `/stats`, `/firewall`, `/hosts/<id>/ips/<ip>`, `/hosts/<id>/jails/<jail>`...), so a dashboard or a log viewer can link straight to it. Without a session, BanviewR asks you to sign in, then opens the page that was asked for.

### Read-only mode, to try it first

Set `READ_ONLY: "true"` in `docker-compose.yml` to look without touching anything: jails, bans, history, statistics, map and firewall audit all work, but BanviewR never changes fail2ban or the firewall. Bans, unbans, jail start, stop and reload, blocklists and the embedded fail2ban are refused by the server, whoever asks (web UI, API, MCP or a background task), the MCP write tools are hidden, and the web UI hides those actions and says why. Accounts, API tokens and settings still work.

Switching to read-only removes nothing either: blocklist rules already in the firewall stay as they are, they are just no longer reloaded. Only the environment lifts it, never the web UI, so a stolen admin account cannot: remove the line and run `docker compose up -d` when you are ready to manage fail2ban with BanviewR. On a central, it also stops changes through its agents, whatever they allow (see [Agent mode](#agent-mode)).

## Managing fail2ban

### How BanviewR stays in step with fail2ban

**Short answer: you can still change fail2ban by hand.** BanviewR has no copy of fail2ban to keep in sync. Each time a page opens, it asks the fail2ban of the machine, so what you see is always what fail2ban has right now.

Whether a change comes from BanviewR or from you (an edit in `/etc/fail2ban`, a `fail2ban-client` command, a reload), fail2ban ends up in the same state. What BanviewR adds:

- every change it makes is written to the **audit log** (who, when, what);
- fail2ban **tests** the change before it applies;
- if fail2ban refuses it, BanviewR **rolls it back** by itself.

**When does BanviewR see a change made by hand?**

| What you change                                                    | When BanviewR shows it    | Why                                          |
| ------------------------------------------------------------------ | ------------------------- | -------------------------------------------- |
| Bans, unbans, jail start or stop                                   | At once                   | Asked live from fail2ban                     |
| Config files (`jail.d`, `filter.d`, ...)                           | At once                   | Read from disk each time                     |
| Ban history                                                        | Within a minute           | Copied from `fail2ban.sqlite3` once a minute |
| A file that also exists as a template in the Configuration library | At once, marked "differs" | Compared, never pushed back by itself        |

BanviewR writes to fail2ban only when someone asks it to. It never puts back its own version over a change made by hand.

**Five things to know**

1. **A setting changed in BanviewR wins over the same setting in `jail.local`.** BanviewR saves jail settings in `jail.d/zz-banviewr.local`, which fail2ban reads last. To use your own value again, change it in BanviewR, or delete that line from `zz-banviewr.local`.
2. **Do not move the socket or the database.** If you change `socket` or `dbfile` in `fail2ban.conf`, the instance shows as unreachable until BanviewR (or its agent) uses the new path.
3. **Leave BanviewR's own firewall sets alone.** Blocklists and manual lists are managed by BanviewR, which loads them into the firewall again (blocklists at start and every 6 hours) and checks every 5 minutes that their rules are still there: a firewall reloaded by Docker, `ufw` or `iptables-restore` gets them back within that time. Unbanning by hand an address that has a timed unban is fine.
4. **History stays in BanviewR.** When fail2ban cleans its database (`dbpurgeage`), BanviewR keeps its own copy, for as long as its retention setting says.
5. **Do not edit a file while BanviewR is saving it.** The last save wins.

### Is each jail working?

A jail can run for months without banning anything, and look fine: after an upgrade, the program it watches may write its lines differently. Example: since OpenSSH 9.8 (Debian 13), sshd writes its connections as `sshd-session`. An old `filter.d/sshd.conf` only knows `sshd`, so SSH attacks are never banned.

BanviewR checks this for you. **Instances, Diagnostics** has a **Jails** section:

1. For each running jail, BanviewR reads the last lines of its log (its files, or the systemd journal through its `journalmatch`), on the instance's machine.
2. It puts them through the jail's filter with `fail2ban-regex`, the same test fail2ban does.
3. It tells you what it found:

| State            | Meaning                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| **Sees**         | The filter matches lines: the jail works                                                             |
| **Quiet**        | Nothing to catch lately: no failure the filter misses                                                |
| **Blind**        | The log holds failures (failed, invalid, denied...) and the filter matches none: attacks go unbanned |
| **No log**       | The jail's log file cannot be read                                                                   |
| **Filter error** | `fail2ban-regex` refuses the filter                                                                  |

When it knows the cause, it names it and gives the fix (for `sshd-session`: a 3-line `filter.d/sshd.local`).

It also lists **config files left behind by an upgrade**: when you changed a file such as `filter.d/sshd.conf`, the package does not replace it but puts its new version next to it (`sshd.conf.dpkg-dist`, `.rpmnew`). fail2ban keeps reading your old one. That is how the `sshd-session` problem happens. Only the filter of a running jail is flagged; other files left behind (actions no jail uses, `jail.conf` under your `jail.local`) are listed folded, as information.

The check runs again **every 6 hours**. When a jail turns blind, loses its log, or an upgrade leaves the filter of a running jail behind, a notification goes to the destinations that send manual actions, and another one once it is fixed.

Only counts leave the machine: no log line, address or user name. Through an agent (0.59.0 or later), `AGENT_LOGS` is not needed. With the Docker image, a jail reading the journal is checked when the machine keeps a persistent journal (`/var/log/journal`, inside the default `/var/log` mount).

### Jail settings

Each jail has its page (click its name on the Jails page): bans now and **Unban all**, `bantime`, `findtime` and `maxretry`, incremental bans (`bantime.increment`, `bantime.factor`, `bantime.maxtime`, shown when fail2ban knows them) and `usedns`, the allow list (`ignoreip`), and a filter test that runs pasted log lines through the jail's filter, or a failregex of your own, with `fail2ban-regex`. Settings and the allow list are for admins, the rest for operators too; every change goes to the audit log.

**Allow lists across instances.** **Allow lists** in the menu answers one question first, machine by machine: would fail2ban ban you there?

- A machine on your network sees your local address. One whose agent connects from the Internet sees your **public** address: tick **This is my public address** on it once, and BanviewR checks that one there.
- A button allows what is missing: the local network another instance already allows, or else your address.

Below, every `ignoreip` entry of the instances you may see, grouped: public addresses, local networks, Cloudflare (its proxies, expected there), host names. Each shows its owner (organisation, country) from the local GeoIP files, and the machines holding it; no address is sent anywhere. Only a whole network of a known operator, or a public range larger than a /16 (IPv4) or a /32 (IPv6), raises an alert.

Admins can name an entry (Home, Office: kept in BanviewR only), allow it on several machines at once, or take it out. It goes into every running jail of each machine, and each of those jails then keeps its own list: a later change to `[DEFAULT]` in `jail.local` no longer applies to it. Very large public ranges are refused. API: `GET /api/all/ignoreip` (`read`, filtered to the instances a token may see) and `POST /api/all/ignoreip` (`admin`).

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

**Making existing config editable.** Many machines keep their jails in `jail.local` and their own filters as `.conf` files, which the editor only shows:

- on `jail.local`, **Make editable** copies each jail's editable keys (the list above, with values the editor accepts) to its own `jail.d/<jail>.local`, after showing the plan: what each jail gets, what stays in `jail.local` (actions and other root commands), and the jails left out (already in `jail.d`, no editable key). `jail.local` itself is not changed: `jail.d` is read after it, so fail2ban runs the same values, now changed from the `jail.d` files. All files are written together, with one config test and one reload, and all removed if anything fails;
- on a `.conf` filter, **Make editable** copies it to the `.local` of the same name, which wins over it, and opens that copy.

An agent needs 0.43.0 or later for the `jail.local` copy (several files in one write).

**Copy to other instances.** On a `jail.d` or `filter.d` file, **Copy to…** writes it, unchanged, to the instances you tick, as the `.local` of the same name (a `.conf` filter becomes a `.local` there). For a jail file, the filters it names come along from the source where the target has none of that name; an existing filter is never replaced, and an existing jail file only with **Replace**. Each instance answers on its own, with the same test, reload and rollback as the editor, and every write goes to the audit log (`config.copy`). Check the log paths afterwards: `logpath` often differs from one machine to another.

**Config library.** **Library** in the menu (admins) keeps `jail.d` and `filter.d` files on the central, each linked to the instances that should hold it. Add one from the editor (**Add to library**, a `.conf` filter is kept as the `.local` of the same name), then link instances in **Edit**. Each card shows, per linked instance, whether its copy is the **same**, **differs**, is **missing** or is **out of reach**. Nothing is written by itself: **Send** writes the template where it differs or is missing (tested, reloaded and rolled back there as in the editor), and **take this one** on a differing instance makes its version the template. Only what the editor could write is kept (no masked secret, no action). Removing a template leaves the files on the instances. Every change goes to the audit log (`library.*`).

_Several machines, different firewalls._ Templates never set a ban action (`action` and `banaction` are refused, as in the editor): each jail takes the `banaction` of the machine it runs on, so the same template works on a machine with nftables and on one with ipset.

- **Machines** (bottom of the Library page) shows, for each instance, which firewall programs it has (`iptables`, `ipset`, `nft`, `firewalld`, `ufw`), its `[DEFAULT] banaction`, and any jail whose action needs a program that is not installed. **Set the banaction** writes the machine's own `jail.d/zz-banviewr-host.local` (`[DEFAULT]` only, plain `action.d` names, those whose program is missing refused), tested, reloaded and rolled back like any change; emptied, the file is set aside and `jail.conf` / `jail.local` rule again.
- A template's card says **incompatible** for an instance where fail2ban would refuse it (its config test, run on a copy of the folder made of links, nothing written) or where the machine's `banaction` cannot work; the reason is shown under the card and nothing is sent there.
- **Machine groups** (`nft`, `ipset`, `web`...): link a template to a group in **Edit** and it reaches every member, those added to the group later included.
- In Docker next to a host fail2ban, BanviewR sees the host's programs through `/usr:/host/usr:ro` (in `docker-compose.yml`, and in the agent's compose when it has `AGENT_CONFIG`); without that mount the programs show as unknown and nothing is flagged. The binary agent and the embedded mode need nothing.

If any step fails, the old file is put back (and fail2ban reloaded again if it had read the new one), and the page shows fail2ban's error. Every save and removal goes to the audit log.

**Secrets.** API keys, passwords and tokens in jail files (`abuseipdb_apikey`, `smtp_password`, action parameters such as `abuseipdb[abuseipdb_apikey="..."]`) are shown as `********(hidden by BanviewR)`: they never leave the machine, through the web or an agent. A file holding one cannot be saved from the editor. Reading a file's content asks your password again too when your sign-in is not recent.

`action.d/` and the action keys of a jail (`action`, `banaction`, `ignorecommand`, `port`, `destemail`...) are left out on purpose: fail2ban runs actions as root, often through a shell with these values in the command, so editing them from the web would mean running anything on the machine. Change those on the machine itself.

A manual ban can also be shorter than the jail's `bantime` (10 minutes to 7 days): fail2ban has no per-ban length, so BanviewR unbans it on time. For longer, use **My list** on the Blocklists page with an expiry.

### Firewall audit and blocklists

The firewall audit reads the host firewall (`iptables-save`, `ipset list`, `nft list ruleset`), which needs the `NET_ADMIN` capability set in `docker-compose.yml`. That capability would also let the container change the host firewall; access to fail2ban's socket already allows as much, since fail2ban runs its actions as root. Blocklists use the same capability to write their ipsets (one per family, `bvr-bl-<id>` and `bvr-bl-<id>-6`) and their iptables and ip6tables rules on the host: `INPUT` drops what comes from a list, `OUTPUT` refuses what goes to it, and when Docker's `DOCKER-USER` chain exists the same rules go there too, since published container ports and containers' own traffic never pass through `INPUT` or `OUTPUT`. Each list has a direction (inbound, outbound or both), changed in one click; the rules move at once. Besides private ranges and signed-in users, a list never holds the machine's DNS servers, so outbound blocking cannot cut name resolution. The last download of each list is kept in `data/blocklists/` (compressed, readable by the container's user only): on start a list loads from it when it is less than 6 hours old, without asking its site, and from it as a last resort when the site does not answer, which the list then says. BanviewR finds out at each read whether ipset and nftables are there: a tool missing, or not allowed to run, is reported on the Blocklists page and in the audit rather than failing silently. Lists do not depend on fail2ban's setup: fail2ban's ban action (iptables, ipset or nftables) only concerns its own bans, BanviewR creates and loads its own sets. Remove `cap_add` to drop the audit and blocklists, the rest keeps working.

**Firewall alignment.** The Firewall page opens on the machine's firewall as a whole, read only, from the same reading as the audit: **Aligned**, or what does not fit, with what to do.

- **iptables-legacy rules next to nftables** (critical): two engines in the kernel, a ban may not apply where expected.
- **Two managers** (firewalld and ufw active, critical), or **a manager bypassed** (critical): firewalld or ufw is active but jails write iptables, ipset or nftables directly, and it may wipe their bans when it reloads.
- **Jails banning in several ways** (iptables, ipset, nftables) and **fail2ban chains or sets no jail uses any more** (to fix).
- **Advice**, which keeps the machine aligned: nftables is available but jails still go through iptables or ipset (the suggested ban action is `nftables-multiport` and `nftables-allports`, set from the Library); Docker publishes ports and no fail2ban rule sits on the forward path.

Each machine card of the Library shows the last state as a pill (aligned, or how many points to check, listed on hover); a click opens that machine's Firewall page. Installed tools are not counted against a machine: iptables next to nft is normal (Docker needs it), only what is active and at odds is. Every instance is checked each hour too (first check 5 minutes after a start); a notification goes to the channels that take manual actions when the state changes (drifting out of line, or back), never at each check. Agents report iptables-legacy from 0.51.0 on; an older one leaves that point unchecked.

## Accounts

- **Roles:** `viewer` looks, `operator` also bans, unbans and drives jails, `admin` also manages the app.
- **Sensitive changes** (create, change or delete an account, create an API token) ask the admin's password again when it was last typed more than 10 minutes ago. They are refused to API tokens.
- **Passwords chosen by an admin** (new account, reset) must be replaced at the first sign-in; nothing else works until then.
- **Disabling** an account signs it out, revokes the tokens it created, and refuses its sign-in until an admin enables it again. Nobody can disable or demote their own account, nor the last enabled admin.
- **Sessions:** each user sees the browsers signed in to their account in Preferences, and signs out the ones they do not recognise.
- **Two-factor sign-in:** each user can turn it on in Preferences: scan the QR code with an authenticator app (Aegis, Google Authenticator, Bitwarden...), type a first code, and keep the ten recovery codes shown once. After that, signing in asks the password, then a 6 digit code (or a recovery code, each usable once). Wrong codes count like wrong passwords for the lockout, a code works only once, other sessions are signed out when it is turned on, and turning it off or getting new recovery codes needs a code. The QR code is drawn by BanviewR itself: the secret never leaves the server, and is encrypted in the database with a key kept in `data/secret.key`: back that file up with the database, without it only recovery codes work. An admin can remove it from someone else's account (lost phone and recovery codes); API tokens do not use it.
- **Forgotten password:** there is no mail to send a link. Whoever has a shell on the server sets a one-time password, printed once, to be replaced at the next sign-in. It also turns two-factor sign-in off, the way back in for an admin who lost both phone and recovery codes:

```bash
docker exec -it banviewr node server/cli.ts reset-password <username>
```

## Agent mode

Shows the fail2ban of another machine in this BanviewR, next to the local one. A small agent runs on that machine (the same Docker image, or [one binary without Docker](#agent-without-docker)) and connects to this server by itself, over an encrypted WebSocket: nothing listens on the agent's side, there is no port to open there.

1. On this server, **Instances and agents** (menu Configure), **Add an agent**: give the machine a name, pick **Docker** or **Binary (systemd)** and what this server may do there: **Read only** (default: bans, configuration with secrets masked and fail2ban's log, nothing changed, binary kept up to date), **Full access** (also bans, jail actions, configuration changes, blocklists) or **Custom**, right by right. You get a one-time code, valid 15 minutes, inside a ready `docker-compose.yml` (the same as [`docker-compose.agent.yml`](docker-compose.agent.yml), with the rights ticked turned on) or a ready command.
2. On the other machine, save that file in a folder and run `docker compose up -d`.
3. The instance shows as online within seconds: jails, current bans, history, statistics and firewall audit, as for a local instance.

**Same machine again** (reinstall, move from Docker to the binary): in the add-agent window, pick **Replace the agent of** that instance rather than a new machine, or click **Reinstall the agent** (**Move to the binary** for a Docker agent) on its line. The code is made on that instance, which keeps its history and blocklists; a new instance would start empty. A name close to an existing agent's gets a warning. **Cut the agent off** on its line stops its secret without deleting the instance: the agent removes its blocklists on its machine and is refused until a new code.

### Agent without Docker

For a machine that has fail2ban but no Docker, the agent also comes as a single binary run by systemd. Same agent, same switches, same checks: only the packaging differs. **It is the recommended way, Docker or not**, and the one the add-agent window picks first: it uses the machine's own `fail2ban-client` and sees every jail's log file without any mount. With the Docker agent, every folder holding a jail's log must be mounted read-only at the same path: a single jail whose log the container cannot see makes fail2ban refuse every config change and reload (bans, blocklists and reading still work).

1. On this server, **Instances and agents** (menu Configure), **Add an agent**, then **Binary (systemd)**: you get one command, with this server's version, its address, the one-time code and the rights ticked (`--write`, `--config read|write`, `--blocklists`, `--logs`) filled in.
2. On the other machine, run it as root. It downloads [`install-agent.sh`](scripts/install-agent.sh) and the agent binary of that exact version from this project's GitHub releases, checks the release's signature and the binary against its `SHA256SUMS`, then installs `/opt/banviewr-agent/banviewr-agent` (linked from `/usr/local/bin`) and the `banviewr-agent` service.

- **Requirements:** Linux amd64 or arm64, systemd, glibc 2.28 or later (Debian 10, Ubuntu 20.04, RHEL 8 and later; not Alpine), fail2ban installed. The installer needs OpenSSL 3 to check the release's signature (Debian 12, Ubuntu 22.04, RHEL 9 and later): on an older system, use the Docker agent. The binary is about 120 MB: it carries its own Node.js runtime, nothing else to install.
- **Settings** are in `/etc/banviewr-agent/agent.env` (root only), with the same names as in the compose file (`AGENT_WRITE`, `AGENT_CONFIG`, `AGENT_BLOCKLISTS`, `AGENT_LOGS`), set from the choice made when adding the agent; `systemctl restart banviewr-agent` after a change (for `AGENT_WRITE` or `AGENT_CONFIG`, run `install-agent.sh --version X.Y.Z --upgrade` instead: it also opens or closes fail2ban's folders to the service). The installer's options set them too, on a later run: a right left out keeps its value. The log is `journalctl -u banviewr-agent`. The secret is kept in `/var/lib/banviewr-agent` (mode 600).
- **Root, but held in.** fail2ban's socket and the firewall are root-only, so the service runs as root, with systemd's sandbox around it: the whole system is read-only except its own folder, fail2ban's run folder, the firewall lock and the `jail.d`, `filter.d` and `fail2ban.d` folders (open only with both `AGENT_CONFIG=true` and `AGENT_WRITE=true`); its binary's folder only with `--auto-update`; `/home` read only (fail2ban checks that every jail's log exists, some live there), a private `/tmp`, and only the capabilities needed to read and change the firewall and to read logs.
- **It uses the machine's own `fail2ban-client`,** so the client always speaks the same protocol as the server, whatever the distribution.
- **Updates.** By hand: `install-agent.sh --version X.Y.Z --upgrade` (the previous binary is kept next to it as `.bak.<date>`; settings and secret are untouched). It refuses a version older than the one installed. The Instances page tells when an agent is older than this server, with the command to run on its machine.
- **Automatic updates** (optional, off by default, binary only): install with `--auto-update` (or tick **Automatic updates** in the add-agent window), and the auto update switch (circular arrows) on the agent's line turns on by itself when the agent first connects with it: a green frame shows it is on. Both are needed, the machine allows it and the central asks it, but the box is enough to set both; turned off by an admin, the switch stays off, until the agent is installed again with `--auto-update`. An agent installed before 0.42.2 keeps its switch as it was: click it once. When this server is newer, the agent is moved to its version as soon as it connects (a central update is followed within a minute) and checked every hour; **Update now** does it at once. The central only sends a version number: the agent downloads that release from this project's GitHub releases itself, checks the release's signature, then the binary against `SHA256SUMS` and its `--version`, never goes back to an older one, keeps the previous binary as `.bak`, and systemd restarts it. The binary lives in `/opt/banviewr-agent/` (linked from `/usr/local/bin`); the service may write that folder only with `--auto-update`. Docker agents update with their image: `docker compose pull && docker compose up -d`.
- **No Internet access on that machine?** Copy `install-agent.sh`, the binary of its platform, `SHA256SUMS` and `SHA256SUMS.sig` from the same release page into one folder, then add `--file ./banviewr-agent-linux-amd64`: nothing is downloaded, and the signature and the binary are checked as a download would be (`--sums <file>` when it sits elsewhere).
- **Signed releases.** `SHA256SUMS.sig` signs the version and `SHA256SUMS` with an Ed25519 key kept outside the repository and GitHub. The agent and the installer carry the public keys and refuse a release without a valid signature, or an older one served under a newer number. The installer cannot vouch for itself: check it with the attestation below.
- **Checking where a file comes from.** Each release's agent binaries, `SHA256SUMS`, `install-agent.sh` and the Docker image carry a build attestation signed by GitHub: it says they were built by this repository's release workflow, from that tag. With the GitHub CLI: `gh attestation verify banviewr-agent-linux-amd64 --repo Erreur32/BanviewR`, or `gh attestation verify oci://ghcr.io/erreur32/banviewr:X.Y.Z --repo Erreur32/BanviewR`.
- **The service is held in.** It runs as root (fail2ban's socket and the firewall need it) with a read-only system, the few folders it writes, three capabilities, other processes hidden and only the usual system calls of a service. A unit written by an older installer keeps its settings: run `install-agent.sh --version X.Y.Z --upgrade` once to get these.
- **Removing it:** `install-agent.sh --uninstall` stops the service, removes the blocklists the central had loaded there and the binary, and sets the settings and the secret aside (`.removed.<date>`) rather than erase them. Then delete the instance on this server.

To build the binary yourself, on the platform you target: `npm ci && npm run build:agent` (result in `dist-agent/`).

With several instances, the sidebar picker adds **All instances**, and labels each one _this server_ (the machine BanviewR runs on) or _agent_. On the Instances page an admin can make one instance the **main** one, typically the fail2ban that guards the network: it is listed first and the app opens on it.

**Ban everywhere.** On an address's page, **Ban everywhere** bans it on every instance at once, each in the jail chosen for it (recidive first, else sshd, else the first running jail; untick an instance to leave it out). Each instance answers on its own, and the window lists where it worked and why not elsewhere (read-only agent, jail missing, instance out of reach). The same checks as a ban on one instance apply: your own address is refused, every ban goes to the audit log and to the notifications.

How it is kept safe:

- **Read-only by default.** The agent answers reads (jails, bans, history, configuration, firewall). Ban, unban and jail start, stop or reload are refused, by the server before anything is sent and by the agent itself.
- **Changes decided on the agent's machine.** Set `AGENT_WRITE: "true"` in the agent's `docker-compose.yml` (a commented line is there) and run `docker compose up -d`: the agent then accepts bans, unbans and jail actions, the Instances page says so. The central cannot turn it on. Each change is written in the central's audit log (who, from where) and in the agent's own log with who asked (`docker logs banviewr-agent`). The agent checks every target again, so no network wide enough to cut the machine off. `READ_ONLY=true` on either side wins.
- **Config through an agent, a second switch.** Jail settings can be read through any agent (0.17.0 or later). Reading fail2ban's files, changing jail settings and editing `.local` files also need `AGENT_CONFIG: "true"` on the agent's machine (plus `AGENT_WRITE` for changes, and the two commented `jail.d` and `filter.d` volumes to keep them). The agent itself refuses these calls without it, and checks every file again (allowed keys, no action, no path) whatever the central sends: a central taken over cannot go further than this machine allows. Secrets are masked before they leave the machine. `AGENT_CONFIG: "read"` (0.23.0 or later) shows the files and jail settings only: no change, even with `AGENT_WRITE`, refused by the agent itself. An older agent is told to update.
- **Blocklists through an agent, a third switch.** With `AGENT_BLOCKLISTS: "true"` next to `AGENT_WRITE` (0.22.0 or later), the Blocklists page of that instance works as for a local one: lists are downloaded and checked on this server, then sent to the agent in chunks and swapped in whole into its firewall (ipsets `bvr-ag-<id>`, rules in INPUT, OUTPUT and DOCKER-USER as chosen). The agent checks every entry again against its own machine: its LAN, its DNS servers and the central's address are never blocked. It only ever touches its own `bvr-ag-*` sets, so a central on the same machine keeps its lists. When the agent comes back (restart, reboot, network cut), its lists are loaded again and the ones removed meanwhile go. Turned off, or the agent refused by the central (instance removed), the agent removes its lists rather than leave them unmaintained.
- **fail2ban's log through an agent, a fourth switch.** With `AGENT_LOGS: "true"` (0.28.0 or later) and `/var/log` mounted read-only, the central reads fail2ban's own log on that machine: the Log page, the Attempts tab of the Jails page and the log lines of an address. Off by default: the log names addresses, and some filters' lines user names. The agent filters the lines there and sends at most one page at a time.
- **One secret per agent.** The code is traded once for the agent's own secret, kept in its `./data/agent-secret` (mode 600). The server only stores hashes of both. A new code from the Instances page enrols the agent again and cuts off the old secret; removing the instance cuts it off too.
- **HTTPS by default, three ways to reach the central.** **Add an agent** asks how the agent reaches this server:
  - **Domain (HTTPS)**: through a reverse proxy with a real certificate (turn on its WebSocket support for `/api/agents/connect`). A self-signed one: mount its certificate and set `NODE_EXTRA_CA_CERTS=/data/central-ca.pem`.
  - **IP and port (pinned HTTPS)**, no domain needed: set `AGENT_TLS_PORT: 3026` on the central (a commented line is in `docker-compose.yml`) and open that port to the agent's address only. The central makes its own certificate on the first start (ECDSA P-256, 10 years, kept in `./data/agent-tls`) and serves the agents' two routes only on that port. The window puts the certificate's SHA-256 fingerprint in the command or compose file (`--fingerprint`, `CENTRAL_FINGERPRINT`): the agent trusts that certificate and no other, so nobody on the way can read the traffic or pose as the central. Keep `./data/agent-tls`: a new certificate cuts every pinned agent off until it is installed again.
  - **IP and port (HTTP)**, for a trusted path only (LAN, VPN): the agent refuses `http://` unless `AGENT_ALLOW_INSECURE=true`, which the window fills in (for the binary, `install-agent.sh` refuses an `http://` address without `--insecure`). The enrolment code, the agent's secret and the bans then cross in clear: filtering by IP keeps others from reaching the central, not from reading the traffic on the way.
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

## Notifications

**Admin, Notifications** sends new bans and manual actions to a webhook (JSON), Discord, Telegram or an MQTT broker. Each destination can be limited, with its **Filters** button:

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

## Cloudflare

Behind Cloudflare's proxy (orange cloud), connections reach your server from Cloudflare's addresses: the firewall cannot stop an attacker fail2ban has banned. **Configure, Cloudflare** also sends the bans there. It comes on top of the firewall: a site outside the proxy is protected by the firewall, a proxied one by Cloudflare, and both can live on the same machine. Nothing is sent until an admin adds a connection, picks its jails and starts it.

The page holds the same guide, step by step, with links to the right Cloudflare pages.

1. **Create the token.** On Cloudflare's [API tokens page](https://dash.cloudflare.com/profile/api-tokens), **Create token**. Under **Policies**, start from scratch with an **Account policy** on your account, and tick one box only: **Account Filter Lists**, level **Edit**, or **Account Rule Lists**, level **Write** (the same right under two names; **Read** is not enough). No expiration, or sending stops that day. Copy it right away: it is shown once.
2. **Add the connection** in BanviewR: the account id (the 32 characters after `dash.cloudflare.com/` in the address of your account home), the token, and one jail to begin with. BanviewR finds the IP list, or creates it. **Test** adds then removes an address no one has (`192.0.2.1`).
3. **Create the rule** on each domain to protect: **Security, Security rules, Create rule, Custom rules**, then **Edit expression** and paste `ip.src in $banviewr`. Action **Block**, order **First** (a rule before it that lets visits through would get round it), **Deploy**. An address in the list is blocked on every zone that has this rule, and only there.
4. **Start** the connection. The next day, look for the rule in **Security, Analytics, Events**, then add the other jails with **Edit**. The token stays as it is unless you click **Change the token**; a new one is tried with Cloudflare before it replaces it.

Someone blocked by mistake: **Blocked addresses**, **Unblock** removes the address from Cloudflare and fail2ban. To let everyone through at once, turn the rule off in Cloudflare.

A free plan has a single list for the whole account. If yours is taken, choose **IP access rules** instead, on the whole account or on one zone; no custom rule is needed, and the token needs the right to edit firewall access rules there.

Every minute BanviewR compares the running bans with what it holds at Cloudflare and sends the difference. If BanviewR stops, what is blocked stays blocked and new bans wait for its return. An instance that does not answer keeps its blocks until their ban ends, then they go as if it had answered; a ban with no end stays. Pausing a connection sends nothing new and leaves its blocks in place until their ban ends; deleting it takes them back first. A list holds 10,000 addresses on plans up to Business: BanviewR warns at 80 %, and past it sends the latest bans first. Each instance gives at most 5,000 running bans per round, counted in the chosen jails only (agents from 0.64.3; an older agent counts all its jails): past that, the oldest are left out and the page says which instance.

**Visitors' own address.** This only works if your web server logs the visitor's address, not Cloudflare's. The same page checks it site by site from the logs your jails watch, on the machine, without asking anyone. When a site is flagged, have the reverse proxy trust the `CF-Connecting-IP` header from [Cloudflare's ranges](https://www.cloudflare.com/ips/) only (`real_ip_header` and `set_real_ip_from` in nginx, `mod_remoteip` in Apache). On an agent it needs 0.62.0 or later.

## API access

The web UI uses a session cookie. Scripts and AI agents use an API token created by an admin in the UI:

```bash
curl -H "Authorization: Bearer bvr_..." http://127.0.0.1:3025/api/auth/status
```

Tokens carry scopes (`read`, `write`, `admin`) and can be limited to some fail2ban instances. A token created as **An AI, through MCP only** is refused by the whole REST API: see [MCP](#mcp).

The global view has its own read routes, with the same answers as their per-instance twins and each row tagged with its `hostId`: `GET /api/all/stats`, `/api/all/history`, `/api/all/threats`, `/api/all/bans` and `/api/all/jails`. They cover the instances the caller may see; the live ones (`bans`, `jails`) list in `unreachable` the instances that did not answer. `POST /api/all/ban` (scope `write`) bans one address on several instances: `{ "target": "203.0.113.7", "on": [{ "hostId": 1, "jail": "recidive" }, { "hostId": 2, "jail": "sshd" }] }`, one result per instance; a token limited to some instances gets `FORBIDDEN` for the others.

The full API is described in OpenAPI, browsable at `/api/docs/` once signed in.

## MCP

AI agents reach BanviewR with an API token, with the same scopes, instance limits and audit log as the API. Give an AI its own token and tick **An AI, through MCP only**: without it, the same token also works with the REST API, where a `write` token bans at once, without the approval described below.

- **HTTP:** `POST /api/mcp` (Streamable HTTP, stateless), header `Authorization: Bearer <token>`
- **stdio:** `BANVIEWR_TOKEN=<token> node server/mcp/stdio.ts`, from the BanviewR folder with the same environment as the server. Only the instances of this machine: the ones behind an agent need the HTTP endpoint

Read tools (`read` scope): `list_instances`, `list_jails`, `active_bans`, `ban_history`, `ban_stats`, `active_threats`, `firewall_audit`, `firewall_sets`, `firewall_set_entries`, `blocklist_check`, `fail2ban_log`, `attempts`, and the `banviewr://threats` resource.

Admin tools (`admin` scope): `diagnostics` (fail2ban reachable, database and log readable, history length, growing bans, recidive, firewall tools), `jail_checks` (each jail's last log lines through its filter, config files left behind by an upgrade).

Write tools (`write` scope): `ban`, `unban`, `jail_action`, `block` (adds to the instance's own blocklist), `approval_status`. They are hidden unless `MCP_WRITE=true`. An agent cannot ban private, local or link-local addresses, nor an address a user is signed in from; these refusals go to the audit log. By default a change asked through MCP does not run: it waits on the **Approvals** page (menu badge, and a notification on the channels set for actions) for a person to accept or refuse it, and expires after 15 minutes (20 waiting at once per token at most). Accepted, it runs as that person, with the same checks, and the audit log keeps the request, the decision and the change. The model can pass a `reason`, shown quoted as its own words, and follow its request with `approval_status`. Only a signed-in person can decide, never a token. A token created with "Run without approval" skips this step: keep it for a trusted script. The option only shows for a token with the `write` or `admin` scope; a read-only token has nothing to approve.

## Privacy

BanviewR is self-hosted and local only. There is no cloud service behind it, no subscription and no telemetry. Banned addresses, logs, accounts and the audit log never leave your machines unless you enable a feature that sends them: notifications go only to the webhook, Discord, Telegram or MQTT destinations an admin creates, and carry the banned address, its country, the jail and the instance name; a Cloudflare connection, off until an admin adds and starts one, sends `api.cloudflare.com` the banned addresses of the chosen jails and the jail's name, with that account's token. Country and operator of an address come from local GeoIP databases; the DB-IP download is optional, started by hand (the larger city database for map points only on its own click), and can update itself once a month if an admin ticks **Update automatically** (off by default; DB-IP is only asked when a newer database is out, at most once a week, and a MaxMind database put there by hand is never replaced). Blocklists an admin turns on are downloaded from their URL then and every 6 hours (a restart reuses a recent copy kept on disk): the site serving a list sees your server's address, nothing else is sent. Neither carries ban data. Installing an agent without Docker downloads its installer and binary from this project's GitHub releases, on the machine where you run the command: GitHub sees that machine's address, nothing else is sent, and nothing is checked or downloaded again afterwards. On an address's page, **Whois (RDAP)** asks the registry who holds the network, on that click only: the address goes to `rdap.org`, which passes the request to its registry (RIPE, ARIN, APNIC, LACNIC, AFRINIC), and its reverse DNS name is looked up through the server's resolver. Its country, operator and known range come from the local files and need no click. The check for new BanviewR versions (**Admin, Updates**) is off by default too: turned on, the server asks `api.github.com` for the latest release number every 12 hours, sending nothing of BanviewR's; GitHub sees the server's address. A newer version then shows to admins as a banner (closed for that version with its cross) and as a dot on the version link of the side menu. Site icons in **Most attacked domains** (Stats page) are off by default as well: an admin turns them on under that card, then the server fetches each listed site's icon from the site itself (its home page, then `/favicon.ico`), at most once a week per site. Only sites already in the ban history are contacted, never the machine itself, link-local or multicast addresses; the browser never calls them and no third-party icon service is used. The site sees your server's address and a plain GET, nothing else. Ban history (addresses, jails, dates) is copied to BanviewR's local database and kept 365 days by default (`BAN_HISTORY_DAYS`), or until the instance is removed.

## Design principles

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

## Roadmap

BanviewR covers the fail2ban part of [LogviewR](https://github.com/Erreur32/LogviewR), from which it was extracted, and much more: external and embedded modes, agents for remote machines, two-factor sign-in, blocklists, configuration editing, guided jail creation, API and MCP. The [CHANGELOG](CHANGELOG.md) lists every release.

Next:

- [ ] Screenshots and a short demo in this README
- [ ] Color theme kept with the account rather than the browser, and a light theme
- [ ] Your ideas and requests: [Discussions](https://github.com/Erreur32/BanviewR/discussions)

## Development

Requirements: Node.js 22.18+ (it runs the TypeScript sources itself).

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

### Embedded mode in development

The embedded fail2ban only starts inside a container (`/.dockerenv`) with `EMBEDDED_ALLOWED=true`, and never next to a host fail2ban. Never run fail2ban on the development machine itself: use the dev container, which has its own network namespace (`NET_ADMIN` and `NET_RAW`, no host network), so its bans and firewall rules stay inside it.

```bash
npm run dev:demo                # real server and pages, made-up machines: no fail2ban needed, login from TEST_LOGIN_* in .env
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

### Stack

| Layer   | Tools                                                                                |
| ------- | ------------------------------------------------------------------------------------ |
| Server  | Fastify 5, zod (schemas shared with the web app), better-sqlite3 + Drizzle ORM, pino |
| Web     | React 19, Vite, TanStack Query, TanStack Router, Zustand, Tailwind 4, i18next        |
| Tooling | TypeScript, Biome, Vitest                                                            |

Layout: `server/` (API), `web/` (UI), `shared/` (schemas and types used by both).

## License

[MIT](LICENSE). BanviewR is not affiliated with the fail2ban project.
