# BanviewR documentation

New here? Start with [How BanviewR works](how-it-works.md), written in plain words.

## Getting started

| Page                                  | What you find there                                            |
| ------------------------------------- | -------------------------------------------------------------- |
| [How BanviewR works](how-it-works.md) | What it does and how, without jargon                           |
| [Features](features.md)               | Everything BanviewR can do, page by page                       |
| [Installation](installation.md)       | Docker Compose, how to reach it, read-only mode, every setting |
| [Embedded mode](embedded.md)          | For a machine that has no fail2ban                             |
| [Agents](agents.md)                   | Several machines in one BanviewR, with or without Docker       |

## Day to day

| Page                                           | What you find there                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------- |
| [Jails and configuration](jails-and-config.md) | Is each jail working, jail settings, allow lists, config editor, templates |
| [Firewall and blocklists](firewall.md)         | Firewall audit, alignment, blocklists                                      |
| [Notifications](notifications.md)              | Webhook, Discord, Telegram, MQTT and Home Assistant                        |
| [Cloudflare](cloudflare.md)                    | Bans sent to Cloudflare for sites behind its proxy                         |
| [Accounts](accounts.md)                        | Roles, two-factor sign-in, forgotten password                              |

## Trust and safety

| Page                                        | What you find there                                  |
| ------------------------------------------- | ---------------------------------------------------- |
| [Security](security.md)                     | How BanviewR is kept hard to misuse                  |
| [Privacy](privacy.md)                       | What can reach outside, and only when you turn it on |
| [Reporting a vulnerability](../SECURITY.md) | How to tell us about a security problem              |

## For scripts and developers

| Page                          | What you find there                                |
| ----------------------------- | -------------------------------------------------- |
| [API and MCP](api.md)         | Tokens, REST API, AI agents                        |
| [Development](development.md) | Running from the sources, stack, design principles |
| [Changelog](../CHANGELOG.md)  | What each version brought                          |

## Compose files

| File                                                            | For                                    |
| --------------------------------------------------------------- | -------------------------------------- |
| [`docker-compose.yml`](../docker-compose.yml)                   | A machine that already has fail2ban    |
| [`docker-compose.embedded.yml`](../docker-compose.embedded.yml) | A machine without fail2ban             |
| [`docker-compose.agent.yml`](../docker-compose.agent.yml)       | Another machine shown in your BanviewR |
| [`.env.example`](../.env.example)                               | Every setting, with its default        |
