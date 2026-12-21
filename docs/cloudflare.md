# Cloudflare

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

---

[Back to the README](../README.md) · [All documentation](README.md)
