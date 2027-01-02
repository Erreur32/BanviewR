<div align="center">

# BanviewR

**See and manage fail2ban from your browser.**

Who is attacking your server, who is banned, and why: on one screen, with buttons instead of commands.

[![Release](https://img.shields.io/github/v/release/Erreur32/BanviewR?style=for-the-badge&color=2f6fe0)](https://github.com/Erreur32/BanviewR/releases)
[![Docker image](https://img.shields.io/badge/ghcr.io-erreur32%2Fbanviewr-2f6fe0?style=for-the-badge&logo=docker&logoColor=white)](https://github.com/Erreur32/BanviewR/pkgs/container/banviewr)
![Platforms](https://img.shields.io/badge/amd64%20%7C%20arm64-111827?style=for-the-badge)
[![License](https://img.shields.io/github/license/Erreur32/BanviewR?style=for-the-badge&color=111827)](LICENSE)

[What it does](#what-it-does) · [How it works](#how-it-works) · [Install](#install) · [Documentation](#documentation) · [Changelog](CHANGELOG.md)

</div>

---

> [!WARNING]
> **A young project, in active development.** Screens and the API can still change between versions. BanviewR drives your firewall: try it in [read-only mode](docs/installation.md#read-only-mode-to-try-it-first) or on a test machine first, keep another way into the server, and read the [CHANGELOG](CHANGELOG.md) before each upgrade. Bug reports and ideas are welcome in [Issues](https://github.com/Erreur32/BanviewR/issues) and [Discussions](https://github.com/Erreur32/BanviewR/discussions).

## What it does

A server on the Internet is attacked all day. [fail2ban](https://github.com/fail2ban/fail2ban) is the guard that shuts the attackers out, but it has no screen: everything is done by typing commands. **BanviewR is that screen.**

- **See:** who is banned, since when, from which country, and how often they come back. Charts, a map and a live view.
- **Act:** ban or unban an address, change a rule, add an address that must never be banned. Each change is checked before it applies.
- **Check:** is every rule still working, and does the firewall really block what it should? BanviewR tells you what is wrong and how to fix it.
- **Block ahead:** load public lists of known bad addresses, and send bans to Cloudflare for sites behind it.
- **Several servers:** follow all your machines from one place.
- **Be told:** a message on Discord, Telegram, a webhook or MQTT when something happens.

The full list is in [Features](docs/features.md).

## How it works

1. BanviewR runs on your server, next to fail2ban, as one Docker container.
2. When you open a page, it asks fail2ban what is going on and shows the answer. Nothing is guessed.
3. When you click a button, it passes the order to fail2ban, which stays in charge. If fail2ban refuses, BanviewR puts things back and tells you why.
4. Every change is written down: who, what, when.

You can still use fail2ban by hand: BanviewR sees it at once. Your data stays on your machines: no online account, no subscription, nothing sent to us.

Read more, in plain words: [How BanviewR works](docs/how-it-works.md).

## Install

Pick the line that matches your machine:

| Your situation                          | File to use                                                  | Guide                                |
| --------------------------------------- | ------------------------------------------------------------ | ------------------------------------ |
| The machine already has fail2ban        | [`docker-compose.yml`](docker-compose.yml)                   | [Installation](docs/installation.md) |
| The machine has no fail2ban             | [`docker-compose.embedded.yml`](docker-compose.embedded.yml) | [Embedded mode](docs/embedded.md)    |
| Another machine, shown in your BanviewR | [`docker-compose.agent.yml`](docker-compose.agent.yml)       | [Agents](docs/agents.md)             |

The usual case, on a machine with fail2ban and Docker:

```bash
git clone https://github.com/Erreur32/BanviewR.git && cd BanviewR
docker compose up -d
```

Then open `http://127.0.0.1:3025` on that machine, create the first admin account, and turn on two-factor sign-in in **Preferences**.

BanviewR answers on its own machine only. To open it from another computer, see [Reaching BanviewR](docs/installation.md#reaching-banviewr). Every setting is listed in [Settings](docs/installation.md#settings-environment-variables) and in [`.env.example`](.env.example).

## Safe by default

BanviewR drives your firewall, so it is built to be hard to misuse:

- it answers on its own machine only, until you decide otherwise;
- no default password, and two-factor sign-in for every account;
- three roles, and a log of every change;
- a read-only mode to look before letting it change anything.
- **API tokens kept on a short leash:** a scope, chosen instances, an end date and the addresses they may call from. Behind a reverse proxy, set [`TRUST_PROXY`](docs/installation.md#behind-a-reverse-proxy-trust_proxy) first, so BanviewR sees the real addresses.

Details in [Security](docs/security.md) and [Privacy](docs/privacy.md). To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Documentation

| I want to...                                       | Page                                                |
| -------------------------------------------------- | --------------------------------------------------- |
| Understand what BanviewR does, in plain words      | [How BanviewR works](docs/how-it-works.md)          |
| See everything it can do                           | [Features](docs/features.md)                        |
| Install it, reach it, set it up                    | [Installation](docs/installation.md)                |
| Use it on a machine without fail2ban               | [Embedded mode](docs/embedded.md)                   |
| Follow several machines                            | [Agents](docs/agents.md)                            |
| Manage rules (jails), allow lists and config files | [Jails and configuration](docs/jails-and-config.md) |
| Check the firewall, load blocklists                | [Firewall and blocklists](docs/firewall.md)         |
| Get notified                                       | [Notifications](docs/notifications.md)              |
| Protect sites behind Cloudflare                    | [Cloudflare](docs/cloudflare.md)                    |
| Manage accounts, recover a password                | [Accounts](docs/accounts.md)                        |
| Use the API, or connect an AI agent                | [API and MCP](docs/api.md)                          |
| Work on the code                                   | [Development](docs/development.md)                  |

All pages: [docs/](docs/README.md).

## What is next

BanviewR started as the fail2ban part of [LogviewR](https://github.com/Erreur32/LogviewR) and grew from there. The [CHANGELOG](CHANGELOG.md) lists every release.

- [ ] Screenshots and a short demo in this README
- [ ] Color theme kept with the account rather than the browser, and a light theme
- [ ] Your ideas and requests: [Discussions](https://github.com/Erreur32/BanviewR/discussions)

## License

[MIT](LICENSE). BanviewR is not affiliated with the fail2ban project.
