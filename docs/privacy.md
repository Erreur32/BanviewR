# Privacy

BanviewR is self-hosted and local only. There is no cloud service behind it, no subscription and no telemetry. Banned addresses, logs, accounts and the audit log never leave your machines unless you turn on a feature that sends them.

## What can reach outside, and only when you turn it on

| Feature                                         | Off by default                                                  | Who is contacted                                                                                                                                   | What is sent                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **Notifications**                               | Yes, until an admin creates a destination                       | The webhook, Discord, Telegram or MQTT destination you chose                                                                                       | The banned address, its country, the jail and the instance name                                |
| **Cloudflare**                                  | Yes, until an admin adds and starts a connection                | `api.cloudflare.com`                                                                                                                               | The banned addresses of the chosen jails and the jail's name, with that account's token        |
| **GeoIP database download** (DB-IP)             | Yes, started by hand; the larger city database on its own click | DB-IP                                                                                                                                              | Nothing about your bans. It sees your server's address                                         |
| **GeoIP automatic update**                      | Yes, an admin ticks **Update automatically**                    | DB-IP, only when a newer database is out, at most once a week                                                                                      | Nothing about your bans. A MaxMind database put there by hand is never replaced                |
| **Blocklists**                                  | Yes, until an admin turns a list on                             | The site serving the list, then and every 6 hours (a restart reuses a recent copy kept on disk)                                                    | Nothing. The site sees your server's address                                                   |
| **Agent without Docker** (install)              | Only when you run the install command                           | This project's GitHub releases, from the machine where you run it                                                                                  | Nothing. GitHub sees that machine's address; nothing is checked or downloaded again afterwards |
| **Whois (RDAP)** on an address's page           | Yes, on that click only                                         | `rdap.org`, which passes the request to its registry (RIPE, ARIN, APNIC, LACNIC, AFRINIC); the reverse DNS name goes through the server's resolver | The address looked up                                                                          |
| **Check for new versions** (**Admin, Updates**) | Yes                                                             | `api.github.com`, every 12 hours                                                                                                                   | Nothing of BanviewR's. GitHub sees the server's address                                        |
| **Site icons** in **Most attacked domains**     | Yes, an admin turns them on under that card                     | Each listed site itself (home page, then `/favicon.ico`), at most once a week per site                                                             | A plain GET. The site sees your server's address                                               |

## Good to know

- **Country, operator and known range** of an address come from local GeoIP files and need no click.
- **Blocklists and GeoIP downloads** never carry ban data.
- **New version found:** it shows to admins as a banner (closed for that version with its cross) and as a dot on the version link of the side menu.
- **Site icons:** only sites already in the ban history are contacted, never the machine itself, link-local or multicast addresses; the browser never calls them and no third-party icon service is used.
- **Ban history** (addresses, jails, dates) is copied to BanviewR's local database and kept 365 days by default (`BAN_HISTORY_DAYS`), or until the instance is removed.

---

[Back to the README](../README.md) · [All documentation](README.md)
