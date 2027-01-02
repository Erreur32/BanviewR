# API and MCP

## API access

The web UI uses a session cookie. Scripts and AI agents use an API token created by an admin in the UI:

```bash
curl -H "Authorization: Bearer bvr_..." http://127.0.0.1:3025/api/auth/status
```

Tokens carry scopes (`read`, `write`, `admin`) and can be limited to some fail2ban instances. Give each tool its own token, with the lowest scope it needs, its instances only, the addresses it calls from and an end date (90 days unless you choose otherwise). A token created as **An AI, through MCP only** is refused by the whole REST API: see [MCP](#mcp).

The global view has its own read routes, with the same answers as their per-instance twins and each row tagged with its `hostId`: `GET /api/all/stats`, `/api/all/history`, `/api/all/threats`, `/api/all/bans` and `/api/all/jails`. They cover the instances the caller may see; the live ones (`bans`, `jails`) list in `unreachable` the instances that did not answer. `GET /api/all/alerts` (and `/api/hosts/<id>/alerts`) gathers what deserves a look, as on the dashboard; warnings about sites, Cloudflare sending, notifications and geolocation only go to a signed-in admin, not to tokens. `POST /api/all/ban` (scope `write`) bans one address on several instances: `{ "target": "203.0.113.7", "on": [{ "hostId": 1, "jail": "recidive" }, { "hostId": 2, "jail": "sshd" }] }`, one result per instance; a token limited to some instances gets `FORBIDDEN` for the others.

For a monitoring tool, these answer for every instance at once:

| Route                   | What it gives                                                                                                                                                                                                                                                                            |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/all/summary`  | Bans over 24 hours and 7 days against the same time before, how serious the addresses are, a verdict (`calm`, `rising`, `busy`), the last ban, and each instance: whether its fail2ban answers, its jails, the addresses banned now                                                      |
| `GET /api/all/history`  | The bans, newest first. `since` (included) and `before` (excluded) take a date such as `2027-01-02T08:00:00Z`; `jail`, `ip`, `limit` (1000 at most) and `offset` too. `more` says that older rows match. To keep up, ask `since` the last `bannedAt` you have and drop the rows you know |
| `GET /api/all/stats`    | Totals and tops, each jail with its `hostId`, and `hosts`: the totals of each instance. `slots=false` leaves the hours out, a much shorter answer                                                                                                                                        |
| `GET /api/all/alerts`   | What deserves a look, `since` when, and the `path` of the page about it. `reserved`: how many warnings on BanviewR's own settings are kept for a signed-in admin                                                                                                                         |
| `GET /api/all/firewall` | The last firewall audit of each instance and when it was made (`checkedAt`, every hour). Nothing is started on the machines                                                                                                                                                              |
| `GET /api/all/attempts` | Addresses fail2ban is counting, the closest to a ban first                                                                                                                                                                                                                               |

Totals over a period come from `stats` or `summary`, never from counting `history`: one answer holds 1000 bans at most.

### What a token can never do

- **Work from elsewhere,** when it is given allowed addresses: a stolen secret is useless from another machine. The address is the one BanviewR sees: behind a reverse proxy, set [`TRUST_PROXY`](installation.md#behind-a-reverse-proxy-trust_proxy) first, or every call seems to come from the proxy.
- **Ban a whole operator.** Networks wider than /16 (IPv4) or /32 (IPv6) are refused, in a jail as in the manual blocklist.
- **Cut you off.** A ban asked with a token is refused for private, local and link-local addresses, and for those of signed-in users, over REST as over MCP. A person may still do it from the web interface.
- **Go past its rights unseen.** A token that is unknown, expired or revoked (`token.refused`), or that tries something its scope or its instances do not allow (`token.denied`), leaves a line in the audit log, once every 10 minutes for the same cause. The secret is never written there.
- **Manage BanviewR.** Accounts, tokens, the editor of fail2ban's files, downloaded blocklists, notifications and agents need a signed-in admin. An `admin` token can still change a jail's settings or add a jail: a monitoring tool never needs that scope.

The full API is described in OpenAPI, browsable at `/api/docs/` once signed in.

## MCP

AI agents reach BanviewR with an API token, with the same scopes, instance limits and audit log as the API. Give an AI its own token and tick **An AI, through MCP only**: without it, the same token also works with the REST API, where a `write` token bans at once, without the approval described below.

- **HTTP:** `POST /api/mcp` (Streamable HTTP, stateless), header `Authorization: Bearer <token>`
- **stdio:** `BANVIEWR_TOKEN=<token> node server/mcp/stdio.ts`, from the BanviewR folder with the same environment as the server. Only the instances of this machine: the ones behind an agent need the HTTP endpoint

Read tools (`read` scope): `overview` and `alerts` (HTTP only), `list_instances`, `list_jails`, `active_bans`, `ban_history`, `ban_stats`, `attacked_sites`, `active_threats`, `firewall_audit`, `firewall_sets`, `firewall_set_entries`, `blocklist_check`, `fail2ban_log`, `attempts`, and the `banviewr://threats` resource. For the history, statistics, sites, threats and alerts the instance is optional: without it, they cover every instance the token may see. The tools that start processes on a machine have their own limit per token (10 firewall audits a minute).

Admin tools (`admin` scope): `diagnostics` (fail2ban reachable, database and log readable, history length, growing bans, recidive, firewall tools), `jail_checks` (each jail's last log lines through its filter, config files left behind by an upgrade).

Write tools (`write` scope): `ban`, `unban`, `jail_action`, `block` (adds to the instance's own blocklist), `approval_status`. They are hidden unless `MCP_WRITE=true`. An agent cannot ban private, local or link-local addresses, nor an address a user is signed in from; these refusals go to the audit log. By default a change asked through MCP does not run: it waits on the **Approvals** page (menu badge, and a notification on the channels set for actions) for a person to accept or refuse it, and expires after 15 minutes (20 waiting at once per token at most). Accepted, it runs as that person, with the same checks, and the audit log keeps the request, the decision and the change. The model can pass a `reason`, shown quoted as its own words, and follow its request with `approval_status`. Only a signed-in person can decide, never a token. A token created with "Run without approval" skips this step: keep it for a trusted script. The option only shows for a token with the `write` or `admin` scope; a read-only token has nothing to approve.

---

[Back to the README](../README.md) · [All documentation](README.md)
