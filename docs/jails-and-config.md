# Jails and configuration

## Is each jail working?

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

A log **BanviewR cannot read** (its folder not mounted with Docker, or the file gone) is told apart from a blind jail: fail2ban may well read it. The check gives the line to mount.

When it knows the cause, it names it and gives the fix (for `sshd-session`: a 3-line `filter.d/sshd.local`).

It also lists **config files left behind by an upgrade**: when you changed a file such as `filter.d/sshd.conf`, the package does not replace it but puts its new version next to it (`sshd.conf.dpkg-dist`, `.rpmnew`). fail2ban keeps reading your old one. That is how the `sshd-session` problem happens. Only the filter of a running jail is flagged; other files left behind (actions no jail uses, `jail.conf` under your `jail.local`) are listed folded, as information.

For each filter, it says **whether something of yours is in it**: the file is compared, on the machine, with the filters of fail2ban's releases (0.10.2 to 1.1.1). _Nothing of yours_: it can be replaced as it is. _N settings of yours_: their names are given, to copy to a `.local` first if you want to keep them. _To compare_: BanviewR does not know this filter. The commands to compare, replace (the old file is kept), test and go back are given one by one. BanviewR never replaces the file itself.

The check runs again **every 6 hours**. When a jail turns blind, loses its log, or an upgrade leaves the filter of a running jail behind, a notification goes to the destinations that send problems, and another one once it is fixed.

Only counts leave the machine: no log line, address or user name. Through an agent (0.59.0 or later), `AGENT_LOGS` is not needed. With the Docker image, a jail reading the journal is checked when the machine keeps a persistent journal (`/var/log/journal`, inside the default `/var/log` mount).

## Jail settings

Each jail has its page (click its name on the Jails page): bans now and **Unban all**, `bantime`, `findtime` and `maxretry`, incremental bans (`bantime.increment`, `bantime.factor`, `bantime.maxtime`, shown when fail2ban knows them) and `usedns`, the allow list (`ignoreip`), and a filter test that runs pasted log lines through the jail's filter, or a failregex of your own, with `fail2ban-regex`. Settings and the allow list are for admins, the rest for operators too; every change goes to the audit log.

**Allow lists across instances.** **Allow lists** in the menu answers one question first, machine by machine: would fail2ban ban you there?

- A machine on your network sees your local address. One whose agent connects from the Internet sees your **public** address: tick **This is my public address** on it once, and BanviewR checks that one there.
- A button allows what is missing: the local network another instance already allows, or else your address.

Below, every `ignoreip` entry of the instances you may see, grouped: public addresses, local networks, Cloudflare (its proxies, expected there), host names. Each shows its owner (organisation, country) from the local GeoIP files, and the machines holding it; no address is sent anywhere. Only a whole network of a known operator, or a public range larger than a /16 (IPv4) or a /32 (IPv6), raises an alert.

Each entry can carry a **comment** and coloured **tags**, created from the same window: click the Comment or Tags cell, here, in the running bans of the Jails page, or on the page of an address (operators and admins; only an admin deletes a tag). They stay in BanviewR, are the same on every machine, and the search finds them. API: `GET`/`POST /api/ip-tags`, `DELETE /api/ip-tags/:id`, `GET`/`PUT /api/ip-notes`; a token limited to some instances does not see them.

Admins can name an entry (Home, Office: kept in BanviewR only), allow it on several machines at once, or take it out. It goes into every running jail of each machine, after the list the config already gives: a later change to `ignoreip` in `jail.local` still reaches those jails. BanviewR only takes out the addresses it added; one that comes from `jail.local`, `jail.conf` or `jail.d` is taken out of that file, and the page says so. A jail created or started later does not get the addresses added before. Very large public ranges are refused. API: `GET /api/all/ignoreip` (`read`, filtered to the instances a token may see) and `POST /api/all/ignoreip` (`admin`).

Changes apply at once through fail2ban's socket. To keep them when fail2ban reloads or restarts, BanviewR also writes them to its own drop-in, `jail.d/zz-banviewr.local`, read last by fail2ban; it never touches `jail.conf`, `jail.local` or your other files. With an address added to an allow list, it also writes `jail.d/00-banviewr.conf` once: an empty `ignoreip`, read first, so that fail2ban always finds a list to add to (`jail.local` still wins over it; it is not written when `jail.conf` sets one itself). Remove a line from the file, or the file, to go back to your own settings. Through an agent, see [Agent mode](agents.md) (`AGENT_CONFIG`).

**New jails** are created from the Jails page (**+ New jail**, admins): BanviewR writes `jail.d/<name>.local`, and `filter.d/<name>.local` for a new failregex, then fail2ban tests and reloads; a jail that does not start leaves nothing behind. The filter, log path and ports of a jail change on its page, in `jail.d/zz-banviewr.local`.

**fail2ban's log level** (`loglevel`) is chosen on the Log page, by an admin, and goes to the audit log. It is kept across fail2ban restarts only when `fail2ban.d` is writable (optional line in the compose files): BanviewR then writes `fail2ban.d/zz-banviewr.local`.

**Writable folders.** The default `docker-compose.yml` mounts `/etc/fail2ban` read-only, then `/etc/fail2ban/jail.d` and `/etc/fail2ban/filter.d` read-write on top of it, so these changes are kept. Without those two lines (or with `:ro` on them) everything still works, but a change made in BanviewR lasts only until fail2ban reloads or restarts, and the jail page says so. In [read-only mode](installation.md#read-only-mode-to-try-it-first), add `:ro` to both lines: BanviewR refuses every change anyway, and the folders stay closed even to the container.

## Config editor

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

**Config templates** in the menu (admins) keeps `jail.d` and `filter.d` files on the central, each linked to the instances that should hold it. Add one from the editor (**Add to templates**, a `.conf` filter is kept as the `.local` of the same name), then link instances in **Edit**. Each card shows, per linked instance, whether its copy is the **same**, **differs**, is **missing** or is **out of reach**. Nothing is written by itself: **Send** writes the template where it differs or is missing (tested, reloaded and rolled back there as in the editor), and **take this one** on a differing instance makes its version the template. Only what the editor could write is kept (no masked secret, no action). Removing a template leaves the files on the instances. Every change goes to the audit log (`library.*`).

_Several machines, different firewalls._ Templates never set a ban action (`action` and `banaction` are refused, as in the editor): each jail takes the `banaction` of the machine it runs on, so the same template works on a machine with nftables and on one with ipset.

- **What bans on this machine**, on the Firewall page (admins), shows which firewall programs the machine has (`iptables`, `ipset`, `nft`, `firewalld`, `ufw`), its `[DEFAULT] banaction`, and any jail whose action needs a program that is not installed. **Set the banaction** writes the machine's own `jail.d/zz-banviewr-host.local` (`[DEFAULT]` only, plain `action.d` names, those whose program is missing refused), tested, reloaded and rolled back like any change; emptied, the file is set aside and `jail.conf` / `jail.local` rule again.
- A template's card says **incompatible** for an instance where fail2ban would refuse it (its config test, run on a copy of the folder made of links, nothing written) or where the machine's `banaction` cannot work; the reason is shown under the card and nothing is sent there.
- **Machine groups** (`nft`, `ipset`, `web`...): link a template to a group in **Edit** and it reaches every member, those added to the group later included.
- In Docker next to a host fail2ban, BanviewR sees the host's programs through `/usr:/host/usr:ro` (in `docker-compose.yml`, and in the agent's compose when it has `AGENT_CONFIG`); without that mount the programs show as unknown and nothing is flagged. The binary agent and the embedded mode need nothing.

If any step fails, the old file is put back (and fail2ban reloaded again if it had read the new one), and the page shows fail2ban's error. Every save and removal goes to the audit log.

**Secrets.** API keys, passwords and tokens in jail files (`abuseipdb_apikey`, `smtp_password`, action parameters such as `abuseipdb[abuseipdb_apikey="..."]`) are shown as `********(hidden by BanviewR)`: they never leave the machine, through the web or an agent. A file holding one cannot be saved from the editor. Reading a file's content asks your password again too when your sign-in is not recent.

`action.d/` and the action keys of a jail (`action`, `banaction`, `ignorecommand`, `port`, `destemail`...) are left out on purpose: fail2ban runs actions as root, often through a shell with these values in the command, so editing them from the web would mean running anything on the machine. Change those on the machine itself.

A manual ban can also be shorter than the jail's `bantime` (10 minutes to 7 days): fail2ban has no per-ban length, so BanviewR unbans it on time. For longer, use **My list** on the Blocklists page with an expiry.

---

[Back to the README](../README.md) · [All documentation](README.md)
