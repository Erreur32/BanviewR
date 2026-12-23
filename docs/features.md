# Features

**Monitoring**

- **Dashboard**: key figures, latest attacks, health, and a **To check** panel gathering every warning (Cloudflare addresses banned, blind jails, firewall, blocklists, agents...) with a link to fix each
- **Live view**: running bans every 5 seconds, bans per minute over the last hour, and the site each ban was about
- **Statistics**: bans over time per jail, share of each jail, heatmap and 24 hour clock, a year day by day, every chart switchable (bars, lines, donut, table)
- **Most attacked domains**: the sites the bans were about, with their jails, addresses and the paths most tried, read locally from the log lines fail2ban keeps with each ban (Nginx Proxy Manager, Apache vhost, nginx with the host before the request); the same site shows on the Live and Log pages
- **Attack map** by country, or in points (per town with the optional DB-IP City database), with the bans of the last hour pulsing
- **Addresses**: repeat offenders ranked from low to critical, and a page per address with its ban timeline, log lines, local GeoIP and the blocklists holding it
- **fail2ban's log** with filters, and attempts in progress with a gauge up to `maxretry`
- **Useful commands** (menu Help): what to type on the machine to check fail2ban, its logs and the firewall, explained, filled in with your jail and address, never run by BanviewR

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

---

[Back to the README](../README.md) · [All documentation](README.md)
