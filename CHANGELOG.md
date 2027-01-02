# Changelog

All notable changes to BanviewR will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.75.0] - 2027-01-02

### Security

- **API tokens can no longer cut you off:** a ban asked with a token over the REST API is refused for private, local and link-local addresses and for those of signed-in users, as it already was over MCP. A person can still do it from the web interface.
- **Refused tokens leave a trace:** an unknown, expired or revoked token, or one that tries something outside its rights, is written to the audit log (`token.refused`, `token.denied`), once every 10 minutes for the same cause, never with its secret.
- **MCP tools that start processes on a machine have their own limit,** per token: a firewall audit could be asked 60 times a minute over MCP against 10 over the REST API.
- **A token can be bound to addresses:** refused from anywhere else, so a stolen one is useless on another machine. Set when it is created; existing tokens keep working from anywhere.
- **A token can no longer ban a very wide network:** /16 (IPv4) or /32 (IPv6) at most, in a jail as in the manual blocklist.
- **A token created over the API without an end date lasts 90 days,** as the form already proposed. `expiresInDays: null` still makes one that never ends.

### Added

- **API for monitoring tools:** `/api/all/summary` (every instance in one call), `/api/all/firewall` (the last audits, nothing started on the machines) and `/api/all/attempts` (who is about to be banned).
- **Ban history by date:** `since`, `before`, `jail` and `offset`, and `more` when older bans match.
- **Alerts say since when** and give the path of their page; a token is told how many warnings are kept for admins, not which.
- **Statistics of all instances** give the instance of each jail and the totals of each instance.
- **MCP:** `overview`, `alerts` and `attacked_sites`; the history, statistics and threats cover every instance when none is given. `ban_stats` leaves the hours out unless asked, a much shorter answer.

### Changed

- **Simpler dashboard:** the five tiles and "In one word" become one frame, with the bans of the last 24 hours as a chart next to the verdict and the other figures. The latest alerts are a table with aligned columns, one line each, the most recent first. Jails with nobody banned are no longer drawn, only counted. The "Health" rings are gone: they repeated the running jails, and a missing geolocation already has its warning.
- **Live page:** its three tiles and its chart become the same frame as the dashboard, the chart on the left and the figures on its right; the last ban now says its address.

### Fixed

- **Critical addresses in the global view:** an address that went through recidive was counted as low, medium or high when all instances were shown together.

## [0.74.1] - 2027-01-01

### Fixed

- **Cloudflare asking to wait is no longer shown as a failure:** when its limit of requests is reached, the connection says it is waiting and that nothing is broken, and BanviewR tries again after 2 minutes, then less and less often. The dashboard only mentions it past 15 minutes. Real failures, a refused token for one, still show at once.

### Changed

- **Dependencies:** `@fastify/static` 11, TypeScript 7.1, TanStack Query and Router, i18next, Biome and the other minor updates; the CI actions too, SonarCloud's scan in version 9.

## [0.74.0] - 2027-01-01

### Added

- **Jails and firewall, all machines at once:** both pages have a tab for every machine together, and open on it when the menu is on all instances. Jails, running bans and ongoing attempts say their machine, and each button acts there; a ban or a new jail first asks for the machine. The firewall page starts with one line per machine, then shows the details of those with a problem.

## [0.73.0] - 2027-01-01

### Added

- **Blocklists, all machines at once:** a tab shows the lists and the firewall sets of every machine in one table, with the machine of each row; every button acts on the machine of its row. The page opens on it when the menu is on all instances. Adding a list then asks which machine gets it, and a machine that does not answer is named.

## [0.72.0] - 2027-01-01

### Changed

- **The machine is always there to choose:** with several machines, the pages about them show a tab per machine next to the title, even when the menu is set on one. The log, live, statistics and dashboard pages also have a tab for all of them. A click changes that page only, except on the dashboard, where the menu follows so that its links open on the same machine.
- **Nothing to report, nothing on screen:** on the dashboard, "To check" only shows when there is something to look at or when a check failed, and the addresses that came back only when there are some. The same goes for the attacked sites in the statistics, and for the message saying that a jail can be changed.

## [0.71.1] - 2027-01-01

### Changed

- **Quieter red buttons:** grey with red text, filled red on hover, when asking to confirm, and at the end of a window that bans. The button on the jails page now just says "+ Ban".

## [0.71.0] - 2027-01-01

### Added

- **Comments and tags on addresses:** on the allow lists, the running bans and an address's own page, write a comment and sort it with coloured tags, created from the same window. The same note shows on all three. Every table of addresses now has a location column, a country flag or an icon for a local network, the addresses close to a ban included. Kept in BanviewR only, and found by the search.

### Changed

- **One frame for the whole interface:** cards, tables and settings share the same corners, title bar and header row; every page starts with the same header, and its tabs are the title bar of the frame, with its search, buttons and refresh on the same line. In the global view, the machines are next to the title.
- **Less text on the pages:** what a tab, a table or a chart is about now shows when the pointer is on its title.
- **Fail2ban log, one machine at a time:** in the global view, a filter picks the machine whose log is shown; the other filters stay as they are.
- **Key figures, one low box everywhere:** dashboard, statistics, live page and an address's page, all the same height.
- **Every tab has its own address** (`/allowlist/public`, `/jails/bans`, `/stats/addresses`): it can be linked and bookmarked, and the back button returns to it. Old `?tab=` links still work.
- **Allow lists, My protection:** the address each machine sees you with comes first, in bold.
- **Blocklists page:** one tab per view, with its search and buttons on the tab line; the figures that repeated the table are gone.
- **Firewall page:** the issues card only shows when there is an issue.
- **Binary agent, first install checked before every merge:** the CI installs the agent for real, then refuses the change unless `banviewr-agent.service` is 644 and `agent.env` is 600.

### Security

- **glob 15 and minimatch 11.0.31:** known moderate and low severity flaws of two libraries used to list the files of the web interface at startup. `@fastify/static` still asks for glob 14, so the fixed version is forced in `package.json`.

## [0.70.1] - 2026-12-31

### Fixed

- **Binary agent, warning repeated in the journal:** systemd said that `banviewr-agent.service` was "marked world-inaccessible". The installer now makes this file readable by all (it holds no secret; `agent.env` stays root only). An installed agent gets it with `install-agent.sh --upgrade`, or at once with `chmod 644 /etc/systemd/system/banviewr-agent.service`.

### Security

- **ws 8.23.4:** two high severity flaws of the WebSocket library that links the central and its agents (a peer could block or exhaust the process), fixed by the upgrade from 8.23.2.

## [0.70.0] - 2026-12-28

### Changed

- **Cloudflare page, only what matters once set up:** each connection is one card: its state, how many addresses it blocks, which machines send. Jails, token, test, pause and removal are behind Edit. The explanations show until a first connection exists.
- **Cloudflare, one tab per machine:** to choose the jails, and to check that the sites log their visitors' address. Each tab says how many jails are ticked, or how many sites are to fix. With one machine chosen in the menu, only that one shows. The sites that are fine stay folded.
- **Messages all look the same:** one frame on every page, with an icon and a colour that says how serious it is: red, does not work; orange, to look at; blue, good to know; green, done. Several warnings were plain coloured text.
- **Check boxes in the colours of the theme,** on every page, no longer the browser's white ones. Lists and scroll bars follow.
- **Texts at the top of the pages and cards:** one sentence per line, no longer cut anywhere. The words that matter (files, delays, limits) are in bold.
- **Page titles** are larger, with the icon of their menu entry.
- **Library is now Config templates** (`/templates`, old links still work): the files kept for several machines, and the groups. Its Machines part moved to the Firewall page of each machine: firewall programs and `banaction`.
- **Same fields everywhere:** one height and frame, the arrow of the app on lists, an eye on every password, short fields for numbers and hours.
- **Notifications:** one card per destination, with a switch, what is sent as buttons to tick, the last error in full; the form grouped by subject. Windows are wider, this one follows the screen.
- **Cloudflare windows laid out again:** the connection on one side, the jails on the other; the method as two tiles, a switch to send or pause, and the name can be changed.
- **Instances:** one card per machine instead of icons in a table: its state, what this server can do there, named buttons, a switch for automatic updates. Adding an agent uses the whole window, choices on one side, what to run on the other. The fail2ban of this server has its own tab.
- **Jail settings in plain words:** attempts allowed, period watched and ban length, one per line, fail2ban's own names kept beside them; same in the new jail window.
- **Users and API tokens:** the tables stay; the windows show roles and rights as tiles with what each allows. A token limited to some instances needs at least one.
- **Preferences laid out again:** your account on top, with Sign out, which left the menu; display on one side, security on the other, sessions below. Each setting is a line with a control of the right size; language, theme and time zone apply at once; password and two-factor open in a window, with an eye to read the password back.
- **Menu groups easier to tell apart:** their names in bold capitals with a line between them, the group and the page on screen in the accent colour.
- **Geolocation page:** wider frames.
- **Cloudflare and Geolocation pages, addresses that match the menu:** `/external/cloudflare` and `/external/geoip`. Old links under `/admin` still work.
- **Jails page, bans that cut off more than an attacker:** the warning says what each one breaks and what to do, with a link to the address and its jail.

### Fixed

- **Cloudflare's Workers address banned, no more false alarm:** `2a06:98c0:3600::103` is a client like any other, no visitor is behind it. The Jails page and the address page no longer ask to spare it, as the dashboard already did.
- **`latest` really moves last:** the image was tagged `latest` as soon as it was put together, before its release existed. Now only the last step of the build moves it. A registry that answers "not found" right after the push is asked again instead of failing the build.

## [0.69.0] - 2026-12-28

### Added

- **Problems sent to your channels, apart from manual actions:** a new "Problems" switch per channel. It sends a machine offline for 5 minutes, bans missing from the firewall, a firewall that cannot be read, a blocklist or an agent update that fails, once when it starts and once when it ends. Firewall alignment, blind jails, Cloudflare and embedded fail2ban stops moved there too: channels that took manual actions get both.
- **To check, six more warnings:** fail2ban's database or log not readable, `recidive` with no log to read, a history too short for growing bans, jails enabled but stopped, geolocation not installed.

### Changed

- **Dashboard, easier to read:** jails with nobody banned are greyed, their 0 too, so the busy ones stand out. In the global view each machine is a coloured tag, no longer a `machine/jail` name. The server and machine states only show when something is wrong. Each line of "To check" stays on one line, in full on hover. Key figures are equal tiles, red when serious attacks were seen; the verdict of the day moves to the top, the jails fill the right half of a wide screen, the busiest ahead, and charts take the colour of the theme.
- **Machine tabs you cannot miss:** with all instances chosen, the jails, blocklists, firewall and configuration pages show each machine as a large tab in its own colour, the one shown filled.
- **Allow lists, one tab per table:** your own protection, public addresses, local networks, Cloudflare and host names each have their tab, with their count. One line per machine and per address; a search looks in every tab.
- **Blocklists page opens on the firewall sets:** what really blocks first, the lists next. Without ipset on the machine, it says so and why, no longer "no set" as if all was read.
- **Jails page without its allow list tab:** the Allow lists page says the same and more; a link leads there.
- **Menu sorted by subject:** Monitor, Ban, Fail2ban, External services, Administration, Help. Preferences open from your name at the foot of the menu, and the search (Ctrl K) still finds them. A folded group no longer shows a count. "Log" is now "fail2ban log", not to be mistaken for the audit log.
- **Addresses are a tab of the statistics:** the count of critical ones shows on Statistics and on the tab. Old links to `/addresses` still work. A link under the busiest addresses of the Attackers tab leads there.

### Fixed

- **A firewall BanviewR cannot read no longer looks fine:** the Firewall page said "No issue" in green under its own error. It now names the jails it could not check, and the dashboard warns about it.

## [0.68.0] - 2026-12-23

### Added

- **Filters left behind by an upgrade, what is yours in them:** BanviewR compares the filter kept with those fail2ban released. It says whether it can be replaced with nothing lost, or names the settings changed here, then gives each command to copy, one line each, with the machine to run it on. Compared on the machine: only the names of the settings leave it.
- **Dashboard, every figure is a link:** a jail opens its own page (on its machine in the global view), the key figures open the addresses, bans or statistics already on what was clicked. The severity bands of the statistics open the addresses of that level.

## [0.67.2] - 2026-12-23

### Fixed

- **Blind jails, one more false alarm:** wrong passwords typed on the machine itself (`sudo`, `su`, a console) share `auth.log` with SSH but have no address to ban: they no longer make the `sshd` jail look blind.
- **A log BanviewR cannot read is not a blind jail:** the dashboard says so apart, as a warning, and the check gives the line to mount its folder with Docker.
- **To check, links to the right place:** each warning opens the check of the machine concerned (its jails first), or its page on that machine, no longer the whole list.

## [0.67.1] - 2026-12-23

### Fixed

- **Firewall alignment, ufw no longer there:** the empty chains ufw leaves behind once uninstalled no longer count as a firewall manager at work, bypassed by the jails.
- **Docker's published ports:** fail2ban's nftables rules set before routing (`chain_hook = prerouting`) cover them, the advice to add a rule on the forward path no longer shows.

## [0.67.0] - 2026-12-23

### Added

- **Help, a new menu group** under Administration, folded at first: it holds the API documentation and a new page, Useful commands: the commands worth knowing on a machine (fail2ban, configuration, logs, firewall, system, BanviewR), explained, with a copy button; give a jail or an address and they are filled in. Those that change something are marked.

### Changed

- **Menu:** the running version now shows under the logo, still linked to the changelog.

### Fixed

- **False alarms in "To check":** a jail is said blind only when its log holds failed sign-ins that no jail reading it catches. Refusals of another kind (ModSecurity, a failed mount, a client that does not speak SSH) no longer count.
- **Cloudflare warnings:** the address Cloudflare gives to programs hosted there (Workers, `2a06:98c0:3600::103`) is a client, not its proxy: banning it is no longer reported. A site with under one Cloudflare address in twenty requests is no longer reported either.

## [0.66.0] - 2026-12-23

### Added

- **Dashboard, "To check":** the warnings each page kept to itself now show on the dashboard, for one instance or all of them, worst first and with a link to the page that fixes them: Cloudflare addresses banned by mistake, sites logging Cloudflare's address, jails that no longer see their log, bans missing from the firewall, blocklists, agents, Cloudflare sending, notifications, geolocation, and your own address missing from the allowlist. Also in the API: `GET /api/all/alerts` and `/api/hosts/<id>/alerts`.

### Fixed

- **Update notice after the image, always:** a release can only be signed and published once its whole build is green, `latest` included, so the app never announces a version that `docker compose pull` does not give yet.
- **Docker image, re-running a release build:** a version already published keeps its image, and `latest` moves only for the newest version, so running an older build again can no longer rewrite an image or take `latest` back.

### Removed

- **Snyk check:** its free plan ran out of tests and turned pull requests red for no reason in the code. `npm audit`, Trivy, CodeQL and SonarCloud still run on every change.

## [0.65.1] - 2026-12-22

### Fixed

- **Docker image, `latest` moves last:** `latest` and `X.Y` now move only once the whole release build has passed (image, agent binaries, release draft). Before, a release that failed halfway could already show up as an update in Watchtower. Merges still publish nothing.

## [0.65.0] - 2026-12-21

### Changed

- **Statistics in one place:** the dashboard keeps its simple view only; the full mode moved to the Statistics page, which now has three tabs: Last 24 h (refreshed every minute, with bans per machine in the all instances view), Trends and Attackers (both over the chosen period). Each figure shows up once, no more doubles between the two pages.
- **Menu:** Configure holds what BanviewR connects to (instances and agents, Cloudflare, geolocation); Administration holds the accounts, the audit log, notifications, updates and, last, Preferences. Accounts that are not admins see Administration with Preferences alone.
- **Cloudflare, choosing the jails:** they come in groups, websites (seen by Cloudflare) and repeat offenders first, both advised, the others (SSH, mail) folded with a note that Cloudflare never sees them and that they fill the 10,000 entry limit. Each jail shows its running bans, and one button ticks the advised ones.

## [0.64.3] - 2026-12-21

### Security

- **fastify 5.12.10:** four high severity flaws of the web server BanviewR is built on (a request that crashes it or holds its resources), found by the new Snyk check and fixed by the upgrade from 5.12.8.

### Fixed

- **Cloudflare, more than 5,000 running bans:** an instance gave its 5,000 newest bans, all jails together, before the chosen jails were picked out, so a busy jail could push the bans of the others out of Cloudflare without a word. The chosen jails are now picked out first, and when an instance still reaches 5,000 the page says which one. Agents need this version to pick out the jails; an older agent still works as before, with the warning.
- **Cloudflare, paused connection:** its blocks stayed for good, even once their ban had ended. A paused connection still sends nothing new, but each block now goes when its ban ends; a ban with no end stays.
- **Cloudflare, blocks of an instance that does not answer:** they were kept for good, even once their ban had ended. They now go when their ban ends, as if the instance had answered; a ban with no end stays, and one that is still running comes back at the next round if the instance answers again.
- **Blocklists, rules lost when the firewall is reloaded:** a reload of the firewall (Docker restarted, `ufw`, `iptables-restore`) removes the rules of the lists, which then blocked nothing for up to 6 hours while the page still said loaded. BanviewR now looks every 5 minutes, on the machine and on its agents: missing rules are put back, a set that is gone is loaded again from the local copy of the list, and a list that cannot be put back says so on its line (**Not in force in the firewall**). Agents need this version to take part.
- **Manual list, entries past 65 536 refused by the firewall:** the list accepts up to 100 000 entries, but its firewall set was made for 65 536, so adding past that failed. Every list's set now has room for 100 000 entries at least; sets made before take it at the next start or refresh.
- **Blocklists, a failed removal passed for done:** turning a list off or deleting it ignored any failure to take its rules or set out of the firewall, so the list could say off and still block. Only "already gone" is ignored now; any other failure (set still in use, firewall locked) is shown, and the list stays on until the removal works.
- **Allow lists follow `jail.local` again:** adding or removing an address from BanviewR wrote the whole list of the jail into `zz-banviewr.local`, so a later change of `ignoreip` in `jail.local` no longer reached that jail. BanviewR now writes only the addresses it added, after the list the config gives (`ignoreip = %(known/ignoreip)s <added>`), with an empty fallback in `jail.d/00-banviewr.conf` so fail2ban always finds a list to start from (not written when `jail.conf` sets one itself). A jail written whole by an older version is turned back the next time its allow list changes. An address that comes from `jail.local` (or `jail.conf`, `jail.d`) can no longer be taken out from BanviewR: the page says to take it out of that file. Agents need this version too.

### Changed

- **Snyk added to the security checks:** dependencies and the Docker image are also scanned by Snyk, next to `npm audit`, Trivy, CodeQL and SonarCloud: on `main`, every week, and on a pull request that changes the dependencies or the `Dockerfile`. It fails on a high or critical vulnerability that has a fix. Snyk runs from its images pinned by digest and receives the dependency tree and the image's package list only.
- **README made short, documentation moved to `docs/`:** the README now says in plain words what BanviewR does and how it works, with a table of links. Everything it held is kept, split by subject in [`docs/`](docs/README.md): installation and settings, embedded mode, agents, jails and configuration, firewall and blocklists, notifications, Cloudflare, accounts, API and MCP, security, privacy (now a table of what can reach outside), development. New page: [How BanviewR works](docs/how-it-works.md), without jargon.

## [0.64.2] - 2026-12-21

### Changed

- **Cloudflare set-up guide, clearer:** the permission of the token is shown in a frame, with the box and the level to tick (**Edit** or **Write**, the same right under two names). A permission that keeps the same name is shown on one line, with its two levels. One action per line, and every word to click or choose is in bold.
- **Signing script:** `scripts/sign-release.mjs` can read the key's passphrase from a file named by `AGENT_SIGNING_PASS_FILE`. Without it, openssl asks for it as before. Nothing changes for installed servers and agents.

### Fixed

- **Active bans, long bans no longer missing:** fail2ban empties its ban history after `dbpurgeage` (one day by default) whatever the length of a ban, so a ban of a week, a year or a permanent one left BanviewR's active bans while the firewall still held it, and its block was withdrawn from Cloudflare. Active bans are now read from the table where fail2ban 0.11 and later keeps the bans still running. After the update, the lists show every running ban and the missing addresses are sent to Cloudflare again. An agent needs the update too.
- **Jail settings, incremental ban time kept:** changing a setting of one jail from BanviewR erased the settings with a dot in their name (`bantime.increment`, `bantime.factor`, `bantime.maxtime` and the like) that BanviewR had written for the other jails in `zz-banviewr.local`. fail2ban lost them at its next reload. They are now kept.
- **Allow lists, the whole Internet no longer passes for Cloudflare:** an entry that merely held one of Cloudflare's ranges, such as `0.0.0.0/0` or `104.0.0.0/8`, was labelled Cloudflare and raised no alert. Only an entry inside one of Cloudflare's published ranges is now labelled so; the others raise the alert of a very large range.
- **Firewall audit, home-made ban actions:** a ban action writing straight in `INPUT` or `DOCKER-USER` raised a false critical alert (chain not hooked), and each rule of the administrator with a source address was shown as a ban left behind, with a command to copy that would have removed that rule. Such a chain is now only checked for the banned addresses it should hold.
- **Ban history, bans no longer missed:** a jail catching up on its log writes bans dated long before the newest ban of the machine, and those never reached the history. Everything fail2ban still holds is now read again at start and once an hour. And an unban, by hand or scheduled, no longer swallows the notification of the bans it copies to the history.
- **Blocklists, allowed addresses protected:** a downloaded list could block an address of the allow list (`ignoreip`), one of Cloudflare's proxies in front of the sites, a public DNS server or a search engine. Those entries are now left out and counted as skipped. A manual list keeps what you put in it.

## [0.64.1] - 2026-12-20

### Security

- **A key in a blocklist's address stays on the server.** The address of a list could hold the key of a paid feed, and any API token with the `read` scope could read it. Answers and the audit log now hide its login, the values of its parameters and what looks like a key in its path. The public lists offered in the form are shown as before, and downloads still use the whole address. Audit log lines written before this version are not changed.

## [0.64.0] - 2026-12-20

### Security

- **Two-factor secrets encrypted in the database** (AES-256-GCM), with a key kept apart in `data/secret.key` (mode 600), made on the first start. Secrets already there are encrypted at that start. **Back up `data/secret.key` with the database:** without it the app's codes no longer work, the sign-in page says so, and only a recovery code (or the command-line reset) gets in. Copies of the database made before still hold them in clear. Going back to 0.63.1 or earlier: its sign-in only takes recovery codes for these accounts.
- **Signed releases.** Each release comes with `SHA256SUMS.sig`, an Ed25519 signature of its version and checksums. The agent's automatic update and `install-agent.sh` carry the public keys and refuse a release that is not signed, signed by another key, or older and served under a newer number. The installer now needs OpenSSL 3, and refuses a version older than the one installed. An agent checks signatures from this version on: the update that brings it is still checked the old way.
- **Failed sign-ins counted before the password or code is checked**, so requests sent together cannot go past the limit. Typing the right password again in a session no longer clears the wrong codes counted for that address.
- **Wrong agent secrets and codes no longer hold back right ones** sent from the same address: only wrong ones count by address, and each agent has its own limit.

### Changed

- **Allow lists page, made again.** It opens on one question, machine by machine: would fail2ban ban you? A machine outside your network is judged on your public address (tick **This is my public address** on it once), no longer on your local one, and a button allows what is missing. Below, addresses are grouped (public, local, Cloudflare, host names), with cards that fit a phone, the operator's logo or colour and the country's flag (bundled, nothing is fetched). Cloudflare's ranges and local networks missing somewhere no longer raise alerts.
- **Allow, name or remove an address on several machines at once**, from that page (admins): it goes into every running jail of the machines ticked, or out of them. Names stay in BanviewR. Very large public ranges are refused. API `POST /api/all/ignoreip`; in `GET /api/all/ignoreip`, `you` and `alerts` have a new shape.

### Fixed

- **Cloudflare: changing the jails no longer replaces the token by accident.** Browsers could fill in a saved password in the **New token** field, and saving then stopped the sending. The field now only shows after **Change the token**, and a new token is tried with Cloudflare before it replaces the one in place.

## [0.63.1] - 2026-12-19

### Security

- **An agent cut off while it connects stays out.** An agent revoked, replaced or removed between its connection and its first message (10 seconds at most) was still accepted, with its rights, until its link dropped. Its secret is now checked again at that message.
- **Agent without Docker: fail2ban's files closed unless needed.** The service may write `jail.d`, `filter.d` and `fail2ban.d` only with both `AGENT_CONFIG=true` and `AGENT_WRITE=true`; they were always writable, and only the agent itself refused. An automatic update does not change the service: run `install-agent.sh --version X.Y.Z --upgrade` once on each machine, and again after changing one of these two rights by hand.
- **Plain http must be asked for.** `install-agent.sh` refuses an `http://` central without `--insecure`, which the **Add an agent** window puts in its command when you choose HTTP.
- **Enrolment code erased after use** from `/etc/banviewr-agent/agent.env` by the installer, a code left by an earlier version included.

### Fixed

- **A network error no longer passes for a refusal.** An agent whose central was unreachable at an address or port holding "401" (port 4010 for instance) took the error for a refused secret and removed its blocklists until it reconnected.

## [0.63.0] - 2026-12-19

### Added

- **Cloudflare set-up guide**, on the Cloudflare page: creating the token with the one permission it needs, finding the account ID, the rule to add on each domain, starting with one jail, checking what is blocked and undoing a mistake, with links to the right Cloudflare pages. A button opens it, one step at a time; the form opens it at the token, for the method chosen, and each connection at its rule.

### Changed

- **Cloudflare page, tidier:** each connection shows its blocked addresses, last round and jails side by side; the site check says at a glance how many sites need fixing, shows the faulty ones first and the fix in a window.

## [0.62.1] - 2026-12-19

### Changed

- **Cloudflare page, how to log the visitors' address:** its own frame, with the complete text to paste (every Cloudflare range) for Nginx Proxy Manager, nginx or Apache, coloured, with a copy button. The expression of the Cloudflare rule gets the same block.

## [0.62.0] - 2026-12-19

### Added

- **Bans sent to Cloudflare** (Configure, Cloudflare; admins, off by default). Behind Cloudflare's proxy a machine's firewall only sees Cloudflare's addresses, so a ban never stopped the attacker there. The running bans of the jails you choose now also go to an IP list of your Cloudflare account, blocked by one custom rule on the zones of your choice, or to IP Access Rules (whole account or one zone) when the only list of a free plan is taken. Several accounts, several instances. The firewall keeps banning as before: sites outside the proxy are covered by it, proxied ones by Cloudflare.
  - Once a minute, only the difference is sent: a restart of fail2ban sends nothing again
  - Never sent: private addresses, those of `ignoreip` on the sending instances, signed-in users, Cloudflare's own, public DNS and search engine ranges
  - An instance that does not answer keeps its blocks; many blocks vanishing at once before their ban ended wait for a confirmation; only blocks made by BanviewR are ever removed
  - A test button, the blocked addresses with their jail, unblocking in fail2ban and Cloudflare together, a notification when sending stops, needs a decision or works again
- **Is each visitor's own address logged?** (same page, every instance). Site by site, BanviewR reads the web logs its jails watch and tells those where visitors show up as Cloudflare, because the reverse proxy does not restore their address: fail2ban then bans Cloudflare instead of the attacker. Read on the machine, only site names and counts leave it. API `GET /api/hosts/:hostId/site-checks`, MCP `site_checks`; agents need 0.62.0.

## [0.61.1] - 2026-12-15

### Security

- **IPv6 clients are counted by their /64.** Sign-in lockouts and every rate limit used to count each address: one machine holds a whole /64 and could pick a fresh address for each try. IPv4 is counted as before, and IPv4 written as IPv6 (`::ffff:203.0.113.7`) as IPv4.
- **Filter tests have their own two slots.** A slow regex could keep `fail2ban-regex` running 15 seconds in each of the five slots that bans, pages and agents share with it, holding them all up; filter tests and jail checks now wait among themselves.
- **Changing your password can revoke your API tokens** (Preferences, for admins): tick "Also revoke the API tokens I created" when the old password may have leaked, since a token made with it would keep working. `POST /api/auth/password` takes `revokeTokens` and answers `revokedTokens`.

## [0.61.0] - 2026-12-15

### Security

- **Signed build provenance.** Each release's agent binaries, `SHA256SUMS`, `install-agent.sh` and the Docker image now carry a GitHub build attestation (Sigstore): `gh attestation verify <file> --repo Erreur32/BanviewR` tells they were built by this repository's release workflow from that tag.
- **The Docker image ships without npm** (never run there) and with the Debian fixes of the day it was built. An image scan (Trivy, pinned) now fails the CI on a known high or critical vulnerability that has a fix: the 0.60.0 image had 45 such findings, this one none.
- **Offline agent install checks the binary.** `install-agent.sh --file` now wants the release's `SHA256SUMS` next to the binary (or `--sums <file>`) and refuses a binary that does not match it, as a download is checked.
- **The agent's service is held in further:** other processes hidden (`ProtectProc=invisible`) and only the usual system calls of a service (`SystemCallFilter=@system-service`). An agent installed before keeps its unit: run `install-agent.sh --version X.Y.Z --upgrade` once.
- **More secrets masked in the config editor:** an address holding `user:password@`, Slack, Discord and Telegram bot addresses, and `Authorization` or `Bearer` values, whatever their key is called.

## [0.60.0] - 2026-12-15

### Changed

- **Far less work for the machine running fail2ban.** Each question to fail2ban used to start a `fail2ban-client` process. The questions asked together now go in a single process over one connection, with fail2ban's own client classes and the same answers. On a real fail2ban 1.1, 80 questions went from 4.4 s to 0.04 s. Attempts, allow lists, the firewall audit and the jail list all gain, and so do agents once updated. Where python3 does not know fail2ban, or with your own `F2B_CLIENT`, BanviewR asks one by one as before.
- **Reading new bans every minute uses fail2ban's own index** instead of reading its whole database.
- **An address's history and the site of each running ban** are read through a new index (added at the first start, nothing to do).
- **Banning many addresses for a chosen time** reads the jail's bantime once, not once per address.

## [0.59.2] - 2026-12-15

### Security

- **fail2ban's own settings are no longer taken for jails.** A `write` token or an operator could ban "in the jail" `logtarget`, `syslogsocket` or `allowipv6`: fail2ban read it as a change of that setting and, with `logtarget`, stopped writing its log where `recidive` and the Log page read it. These names are refused everywhere (API, MCP, agents), and once more right before the command. `POST /api/all/ban` now checks its jail names like the other routes.
- **Two-factor sign-in: typing the right password again no longer resets the count of wrong codes.** Someone holding the password could guess codes without ever being locked out. The count of failures of an address over every account is no longer reset by a successful sign-in either.
- **Wrong passwords when changing one's password, and wrong codes when turning two-factor off or renewing the recovery codes, lock after 5**, like the sign-in.
- **MCP: one message per request.** A batch of 100 tool calls counted as one request for the rate limit. A token can have 20 changes waiting for approval at most.
- **MCP over stdio never touches this machine for a remote instance**: instances behind an agent are refused there, use the HTTP endpoint.

### Added

- **Tokens for an AI, through MCP only** (API tokens, New token). Such a token is refused by the REST API, so a change cannot skip the approval with a direct call. Existing tokens keep working as before: create a new one for each AI that has the `write` scope.

## [0.59.1] - 2026-12-12

### Changed

- **Files left behind by an upgrade: only the ones that matter warn.** The filter of a running jail (the one that can make it blind, as `filter.d/sshd.conf` did) is flagged and notified; other files the package updated next to yours (actions no jail uses, `jail.conf` under a `jail.local`) are listed folded, as information, without a notification. Seen on a real machine with 14 such files, 13 harmless (typo fixes).

## [0.59.0] - 2026-12-12

### For users

- **Is each jail working? (Instances, Diagnostics, new Jails section).** For each running jail, BanviewR reads the last lines of its log (files, or the systemd journal through its `journalmatch`) on the instance's machine and puts them through the jail's filter with `fail2ban-regex`. Each jail is shown as Sees, Quiet, Blind (failures in the log, none matched: attacks go unbanned), No log, or Filter error. Known causes are named with their fix: since OpenSSH 9.8 (Debian 13) sshd writes `sshd-session`, which an old `filter.d/sshd.conf` does not know. Found on a real machine whose sshd jail had been blind since its Debian 13 upgrade.
- **Config files left behind by an upgrade** are listed: a `.dpkg-dist`, `.dpkg-new`, `.ucf-dist` or `.rpmnew` next to a fail2ban file means the package shipped a newer version and fail2ban still reads yours.
- **Notification when a jail goes blind.** The check runs every 6 hours on every instance; a jail turning blind, losing its log or its filter, or a file left behind by an upgrade sends a notification (with the manual actions), and another one once fixed.
- Only counts leave the machine: no log line, address or user name. Results are kept 10 minutes, **Check again** runs a fresh one.

### API and MCP

- `GET /api/hosts/:hostId/jail-checks` (`admin`, `fresh=1` to skip the 10-minute result) and the MCP tool `jail_checks`.
- Agents: new `jailChecks` call, from agent 0.59.0. It does not need `AGENT_LOGS`: only counts are sent.

## [0.58.2] - 2026-12-12

### Documentation

- **README: how BanviewR stays in step with fail2ban.** New section at the top of "Managing fail2ban": BanviewR keeps no copy of fail2ban and reads it live, so changes made by hand are fine and show at once (history within a minute); what BanviewR adds (audit log, test, rollback); five things to know, among them that a setting changed in BanviewR (`jail.d/zz-banviewr.local`) wins over the same setting in `jail.local`.

## [0.58.1] - 2026-12-11

### Fixed

- **Old SonarCloud findings cleared** (reliability and security ratings back from D to A): the dates of the stats charts sort with `localeCompare`; a downloaded GeoIP database is checked through its metadata before it replaces the working one (same behavior, written so the check is explicit); `scripts/world-map.mjs` takes no path from the command line (it reads `ne_110m_admin_0_countries.geojson` in the current folder); `server/test-utils.ts` (test helpers with fake `/tmp` paths) is left out of the analysis like the tests.

## [0.58.0] - 2026-12-11

### For users

- **A turning ring while a page loads.** Every page that waits for fail2ban, an agent or the database (Jails, Live, Dashboard, Addresses, Log, Firewall, firewall sets, blocklists, configuration, instances, address page, admin pages) shows a spinner instead of a plain "Loading..." line. When a try failed (an agent still reconnecting after the central restarted, a slow instance), the error shows with a spinner and "Trying again..." while the next try runs, so a page that is still trying no longer looks broken.
- **Notes that are not essential can be closed** with their cross: the privacy notes of Notifications and Blocklists, "your address is covered" on the Allowlist and Ignore tabs, the full configuration access note. They stay closed in this browser; **Preferences, Show closed notes again** brings them back. Warnings about a real problem cannot be closed.

## [0.57.0] - 2026-12-11

### For users

- **Site icons in "Most attacked domains"** (Stats page), ported from LogviewR. Off by default: an admin ticks **Show the sites' icons** under the card. The server then fetches each listed site's icon from the site itself (home page, then `/favicon.ico`), so LAN-only sites get their real icon; the browser never calls the sites and no third-party icon service is used. Only sites already in the ban history are fetched, never the machine itself, link-local or multicast addresses, redirects stay on the same site, answers are images only, size and time are capped, and each icon is kept a week (a day when none was found). The switch is written to the audit log. Without an icon, the site's first letter shows.

## [0.56.2] - 2026-12-11

### Fixed

- **No false warning under "Most attacked domains".** The Stats card no longer says that some bans were "not read yet" because of an old agent: the count also took in bans whose log lines fail2ban no longer keeps, so it showed up with every agent up to date. The card now only lists the sites.
- **Wider "Most tried paths" column** in the same card: it takes almost half of the table, so long paths are no longer cut short.
- **One machine tag per group of jails** in the Jails column of "Most attacked domains" and of the Addresses page: the jails of one instance follow its tag, instead of the tag repeated before each jail.

## [0.56.1] - 2026-12-10

### Fixed

- **Self-signed certificate of the agent port.** About one certificate in 256 got a serial that is not valid DER (a leading zero byte) and could not be read: the central's HTTPS port for agents (`AGENT_TLS_PORT`) would then not start, and the MQTT test made CI red now and then. The serial now always starts with a byte from 0x40 to 0x7f. A certificate already made and working is kept as is.

## [0.56.0] - 2026-12-10

### For users

- **The site a ban was about, on the Live and Log pages.** Live has a "Targeted site" column (running bans and the feed); on the Log page, Ban, Ban restored, Unban and Already banned lines show the site and path after the address. Both come from BanviewR's own history, read locally from what fail2ban keeps with each ban: a ban newer than the last sync (one minute) gets its site at the next refresh. "Failure" lines have none: fail2ban keeps the request only when it bans. Jails whose log names no site (ssh, mail, recidive) show nothing.

### For integrators

- `GET /api/hosts/:hostId/bans` and `/api/all/bans` carry `domain` and `path` too, from the history (left out when the ban is not synced yet). Log lines (`/logs`, `/all/logs`) carry them on ban, restore, unban and already banned lines. Fields added only: nothing renamed or removed.

## [0.55.0] - 2026-12-10

### For users

- **Log page: allow-listed addresses read like the other events.** fail2ban's "Ignore 192.168.32.206 by ip" lines now show an "Allow list" badge, the flag, the address and its network, and why fail2ban left it alone: the jail's ignoreip, the machine's own address (ignoreself), a DNS name in ignoreip or ignorecommand. "Lines about an address" includes them. An agent older than this version sends them as plain text, as before.

## [0.54.2] - 2026-12-10

### Security

- **Lighter server, fewer libraries in production.** Node runs the TypeScript sources itself (Node 22.18 or later): tsx and the esbuild binary it brought are gone from the image, and so are the web libraries (React, TanStack, i18next, zustand), which the built pages already hold. dotenv gave way to Node's own `.env` loader. 210 packages in production before, 183 now.
- **Agent secret written owner-only from its first byte.** A re-enrolment used to write the new secret over the old file before narrowing its rights; it now goes to a new owner-only file, renamed over the old one. The agent's data folder is created owner-only.
- **Release files cannot change.** Releases are immutable on GitHub from now on: the binaries and `SHA256SUMS` an agent downloads stay those of the build. The release workflow stops instead of sending files again to an existing release.

### For operators

- Docker agents set up before keep their command (`node --import tsx server/agent.ts`): the image holds an empty module under that name. The compose file now says `node server/agent.ts`, and the password reset is `docker exec -it banviewr node server/cli.ts reset-password <username>`.
- Minor and patch updates of the libraries (Fastify plugins, TanStack, Vite, ws, Biome, flag-icons 7.8.0).

## [0.54.1] - 2026-12-10

### Security

- **Sign-in lockout per account and address.** Five wrong passwords or codes used to lock an account for everyone for 15 minutes: anyone who knew the username could keep its owner out. They now lock that account from that address only; an address stays locked after 20 failures over all accounts, and an account after 100 from all addresses together. The password reset from the command line clears them all.
- **Whois for people only.** `/api/ips/:ip/whois` sends the address to rdap.org: it now refuses API tokens, so a script or an AI never sends addresses out on its own. The web UI is unchanged.

## [0.54.0] - 2026-12-10

### For users

- **Most attacked domains** (Statistics, one instance or all): each site with its bans, addresses, jails, the paths most tried and the last ban. The site and path are read locally from the log lines fail2ban keeps with each ban (Nginx Proxy Manager, Apache vhost, a host written before the request line); nothing is sent anywhere. SSH and mail jails name no site.
- **Address page**: a "Targeted site" column in the ban history when one of its bans names one.
- Bans recorded before this version get their site once: on the first sync with this version (or an agent 0.54.0), BanviewR reads back what fail2ban still holds.

### For integrators

- `GET /api/hosts/:hostId/domains?days=30` and `GET /api/all/domains?days=30` (read): `{ domains: [{ domain, bans, ips, jails, paths, lastBanAt, topIps }], withDomain, unread }`.
- History rows (`/history`) carry `domain` and `path` (`''` none named, `null` not read yet).
- Agent protocol: `bansSince` rows carry `domain` and `path` (agents 0.54.0 and later).

## [0.53.1] - 2026-12-10

### For users

- **Live page timeline.** A click on a minute of the "bans per minute" chart keeps that minute's bans in the list (the other columns dim, "Show all" or a second click undoes it). Scrolling the list lights, on the chart, the minutes of the rows on screen.

## [0.53.0] - 2026-12-10

### For users

- **Log page redone.** The message column takes the room left and wraps; time, level and jail stay narrow. Each kind of line has its colour (ban in red, failure in amber, unban in green, errors and warnings marked on the left edge), events show as a badge, and each address has its country flag and operator, from the local GeoIP files.
- **Log of all instances.** With "All instances" chosen, the Log page merges every machine's log by time, with a Machine column; a machine whose log cannot be read is named above.
- **One colour per machine.** In the global view, jails carry their machine as a coloured tag (Live, Addresses, Statistics, Dashboard, an address's bans, Log), the same colour on every page.
- **Who an address is.** The address page opens on a card with its flag, place, operator and AS number, network type (public, private...), known provider and published range, also for an address never banned. **Whois (RDAP)** adds, on click, the network name, holder, range, registry country, abuse contact, reverse DNS name and dates; the button says where the address goes.
- **Notifications table on fewer lines.** Name, kind and state on one line, filters below; destination and errors shortened (full text on hover); event switches and buttons on one line.
- **Wider tooltips** on charts and on the map (Live, Statistics, Dashboard): one line per series or per ban (flag, address, jail and date), no wrapping.

### API

- `GET /api/all/logs`: every instance's log merged by time, each line with its `hostId`, plus `unreadable` and `unreachable`.
- `GET /api/hosts/:hostId/logs` and `/api/all/logs`: new `geo` map (address to country and operator).
- `GET /api/ips/:ip` (local facts) and `GET /api/ips/:ip/whois` (RDAP, rate limited), read scope.

## [0.52.0] - 2026-12-10

### For users

- **New version notice.** Admin, Updates turns on a check of the latest BanviewR release on GitHub (off by default, the page says what is sent: one request every 12 hours, no BanviewR data). When a newer version is out, admins see a banner at the top of every page, with its release notes and a cross that closes it until the next version, and the version link of the side menu turns to the accent colour with a pulsing dot (still when the system asks for less motion), opening the release notes.

### API

- `GET /api/updates`, `PUT /api/updates` (on or off) and `POST /api/updates/check`, admin session only.

## [0.51.4] - 2026-12-10

### For users

- **API tokens say what they follow.** The Instances column shows "All, future ones included" (accent) for a token on every instance, which reaches instances added later, a new agent for example; or "Fixed list" and its instances, which never grows by itself. The hover text says what that means.

## [0.51.3] - 2026-12-10

### Fixed

- **Messages above windows.** A message (test sent, error, saved) shown while a window is open appeared behind it, under its dark backdrop. Messages now go inside the open window, in the same corner, readable and clickable, on every window and confirmation of the app.

### For users

- **Shorter API token form.** "Every instance" is ticked by default (instances added later included); untick it to pick some, with Check all and Uncheck all. "Run without approval" only shows for a token that can change something: a read-only token has nothing to approve.

## [0.51.2] - 2026-12-10

### For users

- **Shorter notification form.** "Every jail" is ticked by default (jails added later included) and hides the list; unticked, the list comes with Check all and Uncheck all. MQTT options fold behind an "MQTT options" button that shows the current choice (QoS, retain, Home Assistant, client ID, TLS).
- **Test before saving.** The add form gets a Test button, for every kind (webhook, Discord, Telegram, MQTT): it sends a test message with the settings as typed and says whether the destination answers. Nothing is stored; an MQTT test is never retained and creates no Home Assistant entity.

### API

- `POST /api/webhooks/test` (admin session): the same body as `POST /api/webhooks`, sends a test message without saving.

## [0.51.1] - 2026-12-10

### For users

- **Firewall alignment in the Library.** Each machine card shows the last alignment check: aligned, or how many points to check (listed on hover). A click opens that machine's Firewall page.

### API

- `GET /api/config/machines`: new `alignment` field per machine (state, kinds, checkedAt), null before the first check.

## [0.51.0] - 2026-12-10

### For users

- **Firewall alignment.** The Firewall page opens on the machine's firewall as a whole: **Aligned**, or what does not fit and what to do. Critical: iptables-legacy rules next to nftables, two managers (firewalld and ufw) active, a manager bypassed by jails that write the firewall directly. To fix: jails banning in several ways, fail2ban chains or sets left behind. Advice: nftables available but jails on iptables or ipset, Docker's published ports outside fail2ban's reach. Installed tools are not held against a machine, only what is active and at odds.
- **Notified when it changes.** Every instance is checked each hour (read only); the channels that take manual actions get a message when a machine drifts out of line or comes back, never at each check.

### API

- `GET /api/hosts/:hostId/firewall`: new `alignment` field (state, managers, Docker, iptables-legacy, ban mechanisms, issues). Existing fields unchanged.

### Under the hood

- Agents report the iptables-legacy rules apart (`legacy` in the firewall dump, 0.51.0 or later). `firewall_alignment` table (migration 0022): last state per instance.

## [0.50.0] - 2026-12-10

### For users

- **MQTT, set up field by field.** A new MQTT destination asks for the broker, port, TLS, username, password and topic separately (no more URL to write with the password inside and its characters to encode).
- **MQTT options.** QoS 1 (acknowledged by the broker, now the default) or 0, retain, a fixed client ID, the broker's certificate checked against public authorities, your own CA (PEM) or not at all, and Home Assistant discovery: a **Last ban** sensor that appears on its own. All of it can be changed later with **Filters**. Existing channels keep working as before (QoS 0).

### Under the hood

- `webhooks.mqtt` column (migration 0021): NULL for a channel made before, which keeps QoS 0.

## [0.49.3] - 2026-12-10

### For users

- **Add an agent confirms the link.** The code window now watches the new agent: "Waiting for ..." while the command has not run, then "linked (agent X.Y.Z): enrolled, connected" with a notification once the code is used and the agent is online. A code that expires first says so, instead of passing an agent already connected for the new one.

## [0.49.2] - 2026-12-10

### For users

- **Instances page refreshes itself.** An agent that enrols, comes online or updates now shows up without pressing F5: the page refreshes every 5 seconds while an agent is on its way (code not used yet, offline, older than this server), every 30 seconds otherwise, and pauses while the tab is hidden.

## [0.49.1] - 2026-12-10

### For users

- **Add an agent: the whole command at a glance.** The code card opens wider and its field shows the whole command or compose file without scrolling, with a **Copy** button on the field itself (a notification and "Copied" confirm it; without the clipboard API, plain http, the text is copied from the selection).
- **No command that cannot work.** With **IP and port (pinned HTTPS)** chosen while this server's `AGENT_TLS_PORT` is off, the window gives no command (it had no fingerprint to put in) and says what to turn on.

## [0.49.0] - 2026-12-10

### For users

- **Allow lists: alerts on their rows.** With many alerts, the list pushed the table to the bottom of the page. Each entry now carries its alerts on its own row (short label, the full sentence on hover), and one line of counters above the table (local networks missing, whole providers, ranges too wide) filters the table to those entries. Only your own address keeps a full line on top.
- **Agent: central by domain or by IP.** **Add an agent** now asks how the agent reaches this server: **Domain (HTTPS)**, as before; **IP and port (pinned HTTPS)**, without a domain; or **IP and port (HTTP)**, for a LAN or a VPN, with a warning on what crosses in clear (`AGENT_ALLOW_INSECURE=true` is filled in, and set by `install-agent.sh` from the address itself).
- **HTTPS by IP, pinned.** With `AGENT_TLS_PORT` (for instance 3026), the central opens an HTTPS port for agents with its own certificate, made on the first start (ECDSA P-256, 10 years, `./data/agent-tls`), serving the agents' two routes only. The window gives the agent the certificate's SHA-256 fingerprint (`--fingerprint`, `CENTRAL_FINGERPRINT`): the agent trusts that certificate and no other.

## [0.48.1] - 2026-12-10

### For users

- **Agent rights in two clicks.** **Add an agent** now offers **Read only** (the default: bans, configuration with secrets masked and fail2ban's log visible, nothing changed on the machine, binary agent kept up to date), **Full access** (also bans, jail actions, configuration changes and blocklists) or **Custom**. In Custom, the configuration is two boxes, read and change, instead of a list whose "No access" left the Config page and the Library blind to the machine.

## [0.48.0] - 2026-12-10

### For users

- **Allow lists across instances.** A new **Allow lists** page puts every instance's `ignoreip` entries side by side (one column per instance, all jails or how many), says what each entry is (loopback, private, CGNAT, IPv6 local, DNS name, or a public address with its organisation, AS number and country from the local GeoIP files) and recognises Cloudflare from its published ranges, bundled, and other operators (Google, AWS, Microsoft, OVHcloud, Hetzner, DigitalOcean, Akamai, Fastly, Oracle, Scaleway, Meta) from their AS number. Nothing is sent outside.
- **Allow list alerts.** Your address allowed on some instances only, or nowhere; a local network missing from some instances; a whole provider allowed; a public range larger than a /16 (IPv4) or a /32 (IPv6). **Only differences** hides the entries set everywhere.

### API

- `GET /api/all/ignoreip` (`read`, limited to the instances a token may see): instances, entries with their identity and where they are set, your address, alerts.

## [0.47.2] - 2026-12-10

### Fixed

- **Library cards easier to read.** Each card lays out its lines as label and value, the labels in a fixed column (Firewall, banaction, Instances, Groups) so values start at the same place on every card, and every card header has the same height. In a problem or an incompatible line, only what is wrong (the banaction, the jail, the instance) is red; the reason after it is plain text.

## [0.47.1] - 2026-12-10

### Fixed

- **Wider Library cards.** Template, group and machine cards are at least 22rem wide (one per row on a phone), and a long reason (incompatible, missing program) wraps instead of running out of the card.

## [0.47.0] - 2026-12-10

### For users

- **Library: machines with different firewalls.** A **Machines** section shows, for each instance, its firewall programs (`iptables`, `ipset`, `nft`, `firewalld`, `ufw`), its `[DEFAULT] banaction`, and each jail whose action needs a missing program. **Set the banaction** writes the machine's own `jail.d/zz-banviewr-host.local` (tested, reloaded, rolled back if refused): templates never set an action, so the same template works everywhere and each machine bans with what it has.
- **Library: incompatible.** A fifth state on template cards: fail2ban on that instance would refuse the file (its config test run on a copy of the folder, nothing written there), or the machine's banaction needs a program it lacks. The reason shows under the card; nothing is sent there.
- **Library: machine groups.** Groups of instances (`nft`, `ipset`, `web`...), created from a **+ Group** button; a template linked to a group reaches every member, those added later included.
- **Host programs in Docker.** `docker-compose.yml` mounts `/usr` read-only at `/host/usr`, and the agent compose of **Add an agent** does when `AGENT_CONFIG` is on, so BanviewR can tell which firewall programs the machine has. Without it they show as unknown and nothing is flagged.

### API

- `GET /api/config/machines`, `PUT /api/config/machines/:hostId` (banaction, banaction_allports), `GET/POST /api/config/groups`, `PUT/DELETE /api/config/groups/:id`; templates take `groupIds` and answer `hostIds`, `groupIds` and the state `incompatible`. Admin session, password asked again for changes, audited as `library.hostActions` and `group.*`.

### Under the hood

- Agent methods `machineProfile`, `dryRunConfig` and `setHostActions` (agents 0.47.0 or later, with `AGENT_CONFIG`; older agents simply show no profile). Tables `host_groups`, `host_group_members`, `config_template_groups` (migration 0020). Machine files (`zz-banviewr-host.local`, `zz-banviewr.local`) cannot go into the library.

## [0.46.2] - 2026-12-10

### Fixed

- **Library edit window.** Its button said "Save and reload", but saving a template writes nothing on the instances: it now says **Save template**.

## [0.46.1] - 2026-12-09

### For users

- **Library as small cards.** Templates are now small cards side by side, grouped by folder (`jail.d/`, `filter.d/`), with a search field. Each card shows one chip per linked instance, a coloured dot saying how its copy compares (the word only when it is not the same), and its actions as icons: send (only when a copy is behind), edit, remove. The edit window is wider and taller.

## [0.46.0] - 2026-12-09

### For users

- **Config library.** A new **Library** page keeps `jail.d` and `filter.d` files on the central, each linked to the instances that should hold it, and shows for each one whether its copy is the same, differs, is missing or is out of reach. **Send** writes the template where it differs or is missing; **take this one** makes an instance's version the template. Nothing is synced by itself. Files are added from the config editor (**Add to library**).

### API

- `GET/POST /api/config/templates`, `PUT/DELETE /api/config/templates/:id`, `POST /api/config/templates/:id/push` and `/pull` (admin session, password asked again for changes), audited as `library.*`.

### Under the hood

- Tables `config_templates` and `config_template_hosts` (migration 0019).

## [0.45.0] - 2026-12-09

### For users

- **Copy jails and filters to other instances.** On a `jail.d` or `filter.d` file of the config editor, **Copy to…** writes it unchanged to the ticked instances, as the `.local` of the same name. A jail brings the filters it names where the target has none of that name (an existing filter never changes); an existing jail file is replaced only when asked. Each instance answers on its own, tested, reloaded and rolled back there as in the editor.

### API

- `POST /api/config/copy` (admin session): `{ from: { hostId, dir, name }, to: [hostId], overwrite, filters }`, one result per instance with the files written. Audited as `config.copy`.

## [0.44.0] - 2026-12-09

### For users

- **Ban everywhere.** An address's page has a **Ban everywhere** button (with two instances or more): it bans the address on every ticked instance at once, each in the jail chosen for it (recidive first, else sshd). Each instance answers on its own; the window then lists where it worked and why not elsewhere. Own address refused, every ban audited and notified, as for a ban on one instance.

### API

- `POST /api/all/ban` (scope `write`): `{ target, on: [{ hostId, jail }] }`, up to 50 instances, one jail each, answered with one result per instance (`ok`, `code`, `error`). A token limited to some instances gets `FORBIDDEN` for the others.

## [0.43.0] - 2026-12-09

### For users

- **Make the existing config editable.** On `jail.local`, **Make editable** shows the plan, then copies each jail's editable keys (enabled, filter, logpath, maxretry, findtime, bantime, ignoreip...) to its own `jail.d/<jail>.local`; actions and other root commands stay in `jail.local`, which is not changed (jail.d is read after it, so fail2ban runs the same values). One config test, one reload, everything removed if anything fails. On a `.conf` filter, **Make editable** copies it to the `.local` of the same name, which wins over it, and opens it.

### Under the hood

- Connectors write several config files at once (`writeConfigFiles`): one test, one reload, all put back on failure; single writes go through it too. New agent method of the same name (agents 0.43.0 and later; older ones are told to update).
- Routes `POST /hosts/:hostId/config/split-jail-local` (`apply: false` for the plan) and `POST /hosts/:hostId/config/filter-local`, admin session, password asked again, audited (`config.splitJailLocal`, `config.filterLocal`).

## [0.42.3] - 2026-12-09

### For users

- **Instances page, short facts instead of sentences.** An agent's line now reads `binary` (or `Docker`), `write` (or `read-only`), `auto update` and, when it applies, `offline` or `update to 0.42.3`, each with its full explanation in a tooltip; the last check and last update moved into the auto update tooltip. The update command shows only when the central cannot update the agent itself.
- The name's badge shows the agent's version (`agent 0.42.3`); the status says `Connected, fail2ban 1.1.0`, so the two versions no longer mix. The `main` badge is gone: the green star marks the main instance, for every role.
- **Firewall page:** a jail's count of banned addresses is red and bold when it holds any, grey at 0.

## [0.42.2] - 2026-12-09

### For users

- **The Automatic updates box is enough.** An agent installed with `--auto-update` (box **Automatic updates** in the add-agent window) now turns on the auto update switch of its line by itself, the first time it connects with it: no second click on the Instances page. An admin who turns the switch off later keeps it off; only a new install with `--auto-update` turns it on again. Written to the audit log (`agent.autoUpdate`, by system).
- **Instances page, compact rows:** diagnostics and main instance are now the first icons of each line, before the name; the main instance shows a green star. The paths and the agent's details sit on up to three columns, so every row has the same low height.

## [0.42.1] - 2026-12-09

## [0.42.1] - 2026-12-09

### For users

- **Instances page: one icon per action, aligned as in GpuViewR.** Diagnostics, make main, update now, auto update, reinstall (or move to the binary), cut off, edit and delete are 32 px icons, each always in the same column (an empty slot where it does not apply), named by their tooltip. An action that cannot run here stays visible but greyed out, its tooltip says why (agent offline, not allowed on the machine, already up to date).
- **The auto update switch shows its position:** a green frame when it is on; its tooltip says **Auto update: on** or **off**, what a click does, and when the machine does not allow it. It used to show the action ("Turn on auto update"), which read like the state.

## [0.42.0] - 2026-12-09

## [0.42.0] - 2026-12-09

### For users

- **Binary agents can update themselves.** When this server is newer than an agent, it asks the agent to move to its own version: as soon as the agent connects (so a central update is followed within a minute), then every hour. It needs two agreements: **Turn on auto update** on the agent's line (Instances page), and `AGENT_AUTO_UPDATE=true` on its machine, set by `install-agent.sh --auto-update` (new box **Automatic updates** in the add-agent window, for the binary). The central only sends a version number: the agent downloads that release from the project's GitHub releases itself, checks it against `SHA256SUMS` and runs `--version` before swapping it in, never goes back to an older version, keeps the previous binary as `.bak`, then systemd restarts it. **Update now** on the line does it at once.
- The agent's line shows whether updates are on here and allowed there, the last update, the last failure and the last check. Without permission on the machine, the outdated line keeps the command to run, with a hint to add `--auto-update`.
- Docker agents keep updating with their image (`docker compose pull && docker compose up -d`).

### Under the hood

- The installer puts the binary in `/opt/banviewr-agent/` (`/usr/local/bin/banviewr-agent` becomes a link; an older binary found there is set aside as `.bak.<date>`), and lets the service write that folder only with `--auto-update` (`ReadWritePaths`); `--no-auto-update` closes it again. Run it once with `--upgrade --auto-update` to move an existing agent over.
- New agent method `selfUpdate` (release number only, checked on both sides), routes `PUT /api/agents/:hostId/auto-update` and `POST /api/agents/:hostId/update` (admin session, audited `agent.autoUpdate`, `agent.update`), migration 0018. The binary is written to disk as it downloads, hashed on the way; a redirect from https to http is refused.
- Tested on the test VM: an agent built as 0.40.9 and installed with `--auto-update` downloaded the real v0.41.0 release, checked it, swapped it in and was back online 27 s after the switch was turned on.

## [0.41.0] - 2026-12-09

## [0.41.0] - 2026-12-09

### For users

- **Replace an agent instead of adding a new instance by mistake.** The add-agent window first asks for which machine: a new one, or the agent of an instance already here (reinstall, move to the binary). Replacing makes the code on that instance, which keeps its history and blocklists, and starts from the rights its last agent had. Typing a name that looks like an existing agent's (`Myoueb_agent` for `Myoueb`) shows a warning with a button to replace that one instead.
- **"Move to the binary"** on a Docker agent's line opens that window on its instance, with Binary chosen, and recalls to stop the old container once the binary is online.
- **"Cut the agent off"** on an agent's line: its secret and any pending code stop working, it is disconnected and removes its blocklists from its machine; the instance, its history and lists stay, shown as cut off. "Reinstall the agent" brings it back.
- **Outdated agent: the line shows the command to run** on its machine, `install-agent.sh --upgrade` for the binary, `docker compose pull && docker compose up -d` for Docker.
- An agent's last mode (Docker or binary) and rights stay shown while it is offline.

### Under the hood

- Table `agents`: last runtime, config access, blocklists and logs announced by the agent, and `revoked_at` (migration 0017). New route `POST /api/agents/:hostId/revoke` (admin, session, audited as `agent.revoke`).

## [0.40.2] - 2026-12-09

### For users

- **The add-agent window says Docker is not the best way:** the Binary choice is marked **Recommended**, and picking Docker shows a warning: the container sees only the folders mounted in it, every jail's log folder must be mounted, and a single log it cannot see blocks every config change and reload. The same warning stays above the compose file. On the Instances page, a Docker agent's line recalls it.

## [0.40.1] - 2026-12-09

### For users

- **Agent without Docker: config changes work with jails logging under /home.** Its service hid `/home` (`ProtectHome=yes`), so fail2ban's config test, run before every config change and reload, failed as soon as one jail read a log there. It now sees `/home` read only (`ProtectHome=read-only`), still without writing there. To get it, run the installer again with `--upgrade`.
- **Binary is now the first choice** in the add-agent window (Docker stays one click away), and the README recommends it: it uses the machine's own `fail2ban-client` and needs no mount for the jails' logs.
- **Docker agent:** the compose file says that a single jail whose log the container cannot see blocks every config change and reload, with an example line to mount another log folder; fail2ban's refusal now says the same for an agent.

### Under the hood

- Full-rights test of both agents on the test VM, with a jail logging under /home: jails, settings kept in `jail.d`, log level kept in `fail2ban.d`, config editor, jail creation with a new filter, ban and unban, jail reload, blocklists, log, firewall audit. Binary 12 of 12; Docker 9 of 12 until that log folder is mounted, then 12 of 12. Each right removed in turn (`AGENT_CONFIG=read`, `AGENT_WRITE` off, agent stopped) is seen by the central and refused with its reason.

## [0.40.0] - 2026-12-09

### For users

- **Jail pages say whether you can change them, and why not:** at the top of a jail's page, a green note when everything is in place (changes apply at once and are kept across a fail2ban reload), or an amber one listing what is missing and how to fix it: read-only mode, an account that is not admin, an agent not connected, `AGENT_WRITE` or `AGENT_CONFIG=true` missing on the agent's machine, an agent too old, or `jail.d` not writable (changes then lost at the next reload). Every reason is listed at once.
- **New jail:** the button no longer disappears without a word. An admin always sees it; the window says first whether a jail can be created there, lists what is missing if not, and offers only an existing filter when `filter.d` is read-only.
- An agent that is not connected now counts as not changeable, instead of the last state it announced.

## [0.39.1] - 2026-12-09

### For users

- **Agents in the menu:** the menu entry and the page are now called **Instances and agents**, so adding an agent (button **+ Add an agent** on that page) is easier to find.

## [0.39.0] - 2026-12-09

### For users

- **Adding an agent asks everything first:** in Instances, **+ Add an agent** now asks the name, then **Docker** or **Binary (systemd)** as two big buttons, then what this server may do there: bans and jails, configuration (no access, read only, read and change), blocklists, fail2ban's log. Each right says in one line what it opens. All are off by default.
- **The file or the command comes filled in:** for Docker, the `docker-compose.yml` with those rights already on and the volumes they need (`jail.d`, `filter.d`, `fail2ban.d` for config changes); for the binary, one command carrying them as options. A right that needs another (config changes and blocklists need bans) is left out until that one is ticked.
- **Changing them later** is explained under the command: which file to edit on that machine and what to run. A new code from an instance row asks the same choices.
- **Installer options** `--write`, `--config read|write`, `--blocklists` and `--logs`: they set the matching lines of `/etc/banviewr-agent/agent.env`, on a first install or a later run (a new code, for example). A right left out keeps its current value.

## [0.38.0] - 2026-12-09

### For users

- **Agent without Docker:** a machine that has fail2ban but no Docker can now join a central. On the Instances page, **Add an agent** offers **Without Docker (systemd)**: one command to run as root on that machine, which downloads the agent of this server's version from the GitHub release, checks it against the release's checksums and installs it as a systemd service. Same agent as the Docker one: read-only by default, with `AGENT_WRITE`, `AGENT_CONFIG`, `AGENT_BLOCKLISTS` and `AGENT_LOGS` decided on its machine, in `/etc/banviewr-agent/agent.env`. Linux amd64 and arm64, systemd, glibc 2.28 or later.
- **The service runs as root but confined** by systemd (read-only system except its own folders, no `/home`, private `/tmp`, firewall and log-reading capabilities only), and uses the machine's own `fail2ban-client`.
- **Update, offline install, removal:** `install-agent.sh --upgrade` keeps settings and secret and the previous binary; `--file` installs a binary copied by hand, with no download; `--uninstall` removes the service and the blocklists loaded there, and sets settings and secret aside. Nothing updates by itself.
- **Instances page:** each agent says how it runs (Docker or without Docker) and is flagged when it is older than this server.

### Under the hood

- Each release now carries `banviewr-agent-linux-amd64`, `banviewr-agent-linux-arm64`, `install-agent.sh` and `SHA256SUMS`. The binary is a Node.js single executable built by `npm run build:agent` (esbuild + `postject`, both dev dependencies), on a native runner per platform.
- The agent reads fail2ban's database with Node's built-in SQLite (`node:sqlite`), in the Docker image too; the central keeps `better-sqlite3`. Both are tested against the same cases.
- `AppError` and the blocklist entry checks moved to modules without database or web server (`server/appError.ts`, `server/blocklistGuards.ts`), so the agent no longer drags them in. The build fails if a native module, Fastify or Drizzle ends up in the agent, and CI builds and starts the binary on every pull request.
- The agent says how it runs in its hello (`runtime`), and `/api/hosts` adds `agent.runtime` and `agent.outdated`. New agent options: `--version`, `--drop-blocklists`.

## [0.37.2] - 2026-12-09

### For users

- **One machine per tab everywhere:** in the all-instances view, the Jails, Firewall and Log pages now show one tab per machine too, like Blocklists and Config, instead of every machine one under the other.

## [0.37.1] - 2026-12-09

### For users

- **Blocklists, one machine per tab:** in the all-instances view, the Blocklists page shows one tab per machine instead of every machine one under the other.

## [0.37.0] - 2026-12-09

### For users

- **Mouse wheel zooms the Stats map** on the pointer, no Ctrl needed. Turning it back on the whole map scrolls the page again, so the map never traps the scroll.
- **The map always stays on screen:** **Bars** is now a button on the map that shows or folds the ranked countries column (it used to replace the map). The column is as tall as the map and scrolls inside.
- **Attack types as a chart:** one ranked bar per fail2ban filter, with its bans and its share of the total, in two columns read top to bottom, instead of a row of chips.
- **Pages use the whole width** right of the menu, also on very wide screens (the 120rem cap is gone); the map height is capped at 75% of the window.

## [0.36.0] - 2026-12-08

### For users

- **Graphite theme:** a fourth theme in Preferences, the neutral dark gray of the first BanviewR versions.
- **Chart colors follow the theme:** jail series, ranked bars and map shades now use a palette made for each theme, on the dashboard and on the Stats page. The most banned addresses get a calm fill instead of red, and the severity tiles (Info to Critical) are tinted instead of bright red blocks, still from neutral to red.
- **Stats map:** a tooltip on each country and point (flag, bans, addresses, share of the located bans), and on the pulsing red circles, which are the bans of the last hour (address, jail, time). A column of countries ranked by bans sits left of the map, with a button to fold it; hovering a country there outlines it on the map.
- **Notifications:** the destination type is picked from four cards with an icon (Webhook, Discord, Telegram, MQTT) instead of a drop-down list; the icon is also shown in the list.
- **Embedded fail2ban card:** on a machine that already has a fail2ban, the card only says it is not needed there, instead of asking to set `EMBEDDED_ALLOWED`, which would change nothing.
- **GeoIP City database:** its card says whether it is updated automatically (it follows the **Update automatically** box of the Country and ASN databases).

### Under the hood

- Theme tokens `cat-1..6`, `cat-other` and `cool` in `web/index.css`; `JAIL_PALETTE` reads them through `var()`, tints use `color-mix()`. `embeddedBlock()` names `HOST_FAIL2BAN` before `NOT_ALLOWED`.

- The GitHub release of each version is now created by the `Release image` workflow once the multi-arch image is published, with the CHANGELOG section of that version as notes.

## [0.35.0] - 2026-12-07

### For users

- **Map colors back in the default theme:** with Steel blue, the countries and the points of the Stats map were drawn black since 0.33.0 (the color ramp was missing from the page), so they could not be read. Fixed; the faintest step is also lighter in Indigo and Teal, so countries with few bans stand apart from those with none.
- **Zoom on the map:** **+** and **-** buttons, **Whole map**, double-click to zoom in, Ctrl (or Cmd) + wheel on the pointer; once zoomed, drag the map to move it. The plain wheel still scrolls the page. Borders stay thin and points shrink slower than the map, so nearby cities come apart.

### Under the hood

- `@theme static` in `web/index.css`: Tailwind 4 drops theme variables no utility class uses, and the ramp `seq-1..5` is only read through `var()` in SVG. `web/mapZoom.ts` (viewBox zoom and pan, kept inside the map, up to 16x) with tests.

## [0.34.0] - 2026-12-07

### For users

- **Back to the page you asked for after signing in:** a link to a BanviewR page (from LogviewR, MyServices, a bookmark) opened without a session now goes through the sign-in page, then to that page, instead of the dashboard. Same after a forced password change and when a session expires while the app is open. Only paths of BanviewR itself are followed: any other address falls back to the dashboard.

### Under the hood

- `web/returnTo.ts`: `safeReturnPath()` keeps a `next` search parameter only when it is a path of the app (one leading slash, no `//`, no backslash, no control character, not the sign-in pages). `/login` and `/change-password` validate it with `validateSearch`.

### Documentation

- README rewritten: what BanviewR is (a complete fail2ban management interface in one Docker container), features grouped by use, a **Security first** section (local use by default, VPN for access from outside, two-factor sign-in, roles, audit log, read-only mode), a quick start, ways to reach BanviewR from the safest, and the reference sections reordered under a documentation index. Version badge now follows the latest release.

## [0.33.0] - 2026-12-06

### For users

- **Color themes:** Preferences has a **Theme** choice with three palettes built on one dominant color: **Steel blue** (the new default), **Indigo** and **Teal**. The color tints the backgrounds, borders, the active menu entry, buttons, tabs, charts and the countries map; red (ban), orange (warning) and green (OK) keep their meaning in every theme (green is lighter in Teal so it stays apart). Applied at once, remembered in this browser like the language, before the first paint so nothing flashes.
- Primary buttons now use the theme color instead of green.

### Under the hood

- Theme tokens in `web/index.css`: `accent-strong`, `on-accent` and a five step sequential ramp `seq-1` to `seq-5`, overridden on `html[data-theme]`. Charts and the map read the ramp through CSS variables instead of fixed hex values. `web/theme.ts` keeps the choice (`bvr.theme` in local storage).

## [0.32.0] - 2026-12-05

### For users

- **New jail:** a **+ New jail** button on the Jails page (admins, instances whose config BanviewR can write) opens a guided form: name, an existing filter or a new failregex, log path, ports, maxretry, findtime and bantime. BanviewR writes `jail.d/<name>.local` (and `filter.d/<name>.local` for a new filter) through the config editor's path: fail2ban tests the config, reloads, and a jail that does not start leaves nothing behind (its files are set aside).
- **Filter, log and ports of a jail:** a card on the jail page shows them, and an admin changes them there. Written to `jail.d/zz-banviewr.local`, tested by fail2ban, reloaded; a refused change puts the file back.

### Under the hood

- `POST /api/hosts/:hostId/jails` (admin, 5 per minute) and `PATCH /api/hosts/:hostId/jails/:jail/source` (admin, 10 per minute), both audited. Jail configs carry `logpath` and `port` as written.
- `port` is now allowed in jail.d files, as names, numbers, ranges and commas only (it ends up in the firewall commands). An agent older than 0.32.0 refuses it.

## [0.31.0] - 2026-12-05

### For users

- **Ban several addresses:** the Ban window of the Jails page has a **One address / Several** switch. Paste a list (one per line, or separated by spaces or commas, 500 at most): each address is checked and written to the audit log as a single ban, the refused ones stay in the window with the reason. One notification for the batch.
- **Ban from the address page:** a **Ban** button next to the address (operators and admins), with the address filled in and the `recidive` jail chosen first when it runs.
- **Incremental bans and usedns:** the jail page shows and changes `bantime.increment` (a returning address banned longer each time), `bantime.factor`, `bantime.maxtime` and `usedns`, when the instance's fail2ban knows them. Kept in `jail.d/zz-banviewr.local` like the other settings.
- **fail2ban's log level:** shown at the top of the Log page, changed there by an admin (audited). Kept across restarts when `fail2ban.d` is writable (optional line in the compose files).

### Under the hood

- `POST /api/hosts/:hostId/jails/:jail/ban-many` (write, 10 per minute), `GET` and `PUT /api/hosts/:hostId/loglevel` (read, admin). Jail settings carry `increment`, `factor`, `maxtime`, `usedns`. MCP still bans one address per call (each one can need an approval).
- Agents: methods `loglevel` and `setLoglevel` (`AGENT_CONFIG` for the change), the extra jail settings, all from 0.31.0. An older agent is told to update instead of dropping them.

## [0.30.0] - 2026-12-05

### For users

- **Map in points:** the countries map of the Stats page has a **Countries / Points** switch. In points, each country with bans gets a dot at its centre, sized by its bans. Bans of the last hour pulse on the map (no animation when the system asks for less motion).
- **City database, optional:** the Geolocation page (admins) can download DB-IP City Lite (about 60 MB, 130 MB of memory). With it, the points sit at the banned addresses' towns, and the address page knows the city. Nothing is downloaded unasked; once there, it is updated with the others when automatic updates are on. **Set aside** moves it to `city.mmdb.off` and the map goes back to countries. A GeoLite2-City file dropped as `city.mmdb` works too.

### Under the hood

- `POST /api/geoip/city` and `DELETE /api/geoip/city` (admin session). Stats carry `places` (up to 300, grouped to about 10 km), located rows carry `city`, `lat`, `lon` when the city database is there. One GeoIP lookup per address for a stats computation.

## [0.29.0] - 2026-12-05

### For users

- **Jail cards:** each running jail's card shows fail2ban's own counters (failing now, failures and bans since it started) and how many files it watches (their paths on hover).
- **Address page:** a **Repeat offender** badge (three bans or more, or one by `recidive`), how often it gets banned (every N days or hours) and a timeline of its bans coloured by jail.
- **Stats legend:** click a jail in the legend of the bans-over-time chart to hide it, click again to bring it back.
- **Firewall audit with fixes:** each issue comes with the command that sets it right on the machine (reload the jail with its actions, ban a missing address again, remove an address left in a set or chain), with a **Copy** button. BanviewR never runs them. For another tool's set or a rule pointing to a missing set, the command only shows what is there. Names that are not plain (a set named to break out of a shell line) get no command. The MCP `firewall_audit` tool gives the same `fix`.

## [0.28.0] - 2026-12-05

### For users

- **Log page:** a new **Log** entry in the menu shows fail2ban's own log (`fail2ban.log`) of the instance, newest first: filter by address or network, jail, text or level, or keep only the lines about addresses (failure, ban, unban). It refreshes every 10 seconds and loads older lines on demand. Times are put back to your time zone even when the container runs in UTC.
- **Attempts in progress:** a new **Attempts** tab on the Jails page lists the addresses fail2ban is counting now, with a gauge of their failures against the jail's `maxretry` and a **Ban imminent** badge one failure before the ban. Addresses already banned in the jail are left out.
- **Log lines of an address:** the address page ends with what fail2ban's log says about it.
- These read `/var/log/fail2ban.log`: mount `/var/log` read-only (the compose files do; the Diagnostics button says when it is missing). On an agent, set `AGENT_LOGS: "true"` too.

### Under the hood

- `GET /api/hosts/:hostId/logs` and `GET /api/hosts/:hostId/attempts` (`read`), MCP tools `fail2ban_log` and `attempts`. New agent methods `logLines` and `attempts`, served only with `AGENT_LOGS=true` (agents from 0.28.0). The log is read from its last 8 MB and from the rotated `.1` file, and kept in memory while it does not change.

## [0.27.0] - 2026-12-05

### For users

- **Diagnostics:** a **Diagnostics** button on each instance of the Instances page (admins). It says whether fail2ban answers, whether BanviewR can read its database, its log and the firewall, how many days of bans fail2ban keeps, which jails do not ban repeat offenders longer (`bantime.increment`) and whether a `recidive` jail runs. Each point worth a look comes with the exact line to add (compose volume, `fail2ban.local` or `jail.local` setting) and the command to apply it. A log file that is empty in the container (the host's `/var/log` not mounted) is reported as such.

### Under the hood

- `GET /api/hosts/:hostId/diagnostics` (`admin`), MCP tool `diagnostics` (`admin`). New agent method `machineFacts`: agents before 0.27.0 report "update this agent" instead of the file checks.

## [0.26.0] - 2026-12-05

### For users

- **Take another tool's set into My list:** in the Firewall sets view, an ipset made by another tool that blocks (no `ACCEPT` or `RETURN` rule) has a **Take into My list** button. Its addresses are copied into the instance's own list, each one checked as if typed by hand (private ranges, too wide networks and signed-in users refused), and written to the audit log. The original set stays as it is: remove it yourself when you are ready. Allow lists are marked as such and never offered. My list now holds up to 100 000 entries (was 50 000).
- **Ranges not to ban:** a ban falling in a published Cloudflare, public DNS (Cloudflare, Google, Quad9) or crawler (Googlebot, Bingbot) range gets a warning badge in the ban tables, a banner on the address page and a warning on the Jails page, saying what banning it breaks. The ranges are the ones their owners publish, checked locally.
- **Allow list overview:** a new **Allow list** tab on the Jails page lists every `ignoreip` entry of the instance with the jails ignoring it, and says whether your own address is covered (so a typo cannot ban you).

### Under the hood

- `POST /api/hosts/:hostId/firewall/sets/copy` (`write`), `GET /api/hosts/:hostId/ignoreip` (`read`; on an agent, needs `AGENT_CONFIG`). Located ban rows carry `safe`.

## [0.25.2] - 2026-12-05

### For users

- **Every add form opens in a window**, from a **+** button in the page header, as on the Blocklists page: **+ New user** and the password reset (Users), **+ New token** with the one-time secret in its own window (API tokens), **+ New destination** (Notifications), and **+ Add** for an address in a jail's `ignoreip` list.

## [0.25.1] - 2026-12-05

### Fixed

- **Firewall of an agent holding large sets** (a dozen public lists, over 16 MB from `ipset list`): the Blocklists page said ipset was missing, the Firewall sets view called it unreadable, and **Addresses** answered that fail2ban did not respond, because the dump went past the agent's output limit or past the size of one message to the central, which then closed the agent's link. The agent now sends its firewall dump compressed (about 5:1), commands that read the firewall may print up to 128 MB, and an answer still too large comes back as an error instead of cutting the link. Upgrade the central first: it reads both forms, an agent before 0.25.1 keeps working.
- Firewall sets are read at most once a minute per instance (was 15 seconds), still read again at once after a list changes.

## [0.25.0] - 2026-12-05

### For users

- **Addresses of a list:** an **Addresses** button on each list that is on opens a window with its IPv4 and IPv6 entries, as the firewall has them now, in numeric order, 200 per page, with a search: an address or a network finds the entries covering it (`1.2.3.4` finds `1.2.3.0/24`), any other text is searched as text.
- **Firewall sets view** on the Blocklists page: every ipset and nftables set of the machine, whoever made it (a BanviewR list, a fail2ban jail, Docker, other), with its type, family, entry count and the iptables chains using it, or a warning when no rule uses it. Each set opens in the same address window. Read-only: sets made by others are shown, never changed.
- **ipset missing:** the Blocklists page says so before anyone turns a list on, when ipset is not on the machine or BanviewR may not run it.
- New MCP read tools `firewall_sets` and `firewall_set_entries`.

### Fixed

- **Firewall audit:** an IPv6 `/32` network in an ipset was read as a single address (the IPv4 host mask was stripped from it).

### Under the hood

- `GET /api/hosts/:hostId/firewall/sets` and `/firewall/sets/entries` (`read` scope). The firewall is read at most once every 15 seconds per instance for both, and read again at once after a list changes.

## [0.24.1] - 2026-12-05

### For users

- **Blocklists:** the direction reads with an arrow (↓ Inbound, ↑ Outbound, ⇅ Both) in the table, the direction menu and the details, and a line under the summary says that lists that are on update by themselves (at start, then every 6 hours).

### Fixed

- **Browser console:** no more Content Security Policy report about `eval`. zod 4 probed `new Function` on its first parse to choose its fast path; the web app now runs zod `jitless`, so the probe is gone and the CSP stays strict (no `unsafe-eval`).

## [0.24.0] - 2026-12-05

### For users

- **Blocklists page redone:** one compact table per instance (list and source, entries, direction, last load, on/off box, reload, details), a summary line, and windows instead of forms at the bottom of the page: **+ Add a list** (known list or URL, direction, turn on at once), **My list** (the hand-made list of the instance) and **Details** (URL, ipset sets, copy in use, last error, direction, delete).
- **Configuration page redone:** a file panel with search, folded folders (`filter.d` folded by default, with counts and editable files marked), a larger editor next to it, a new `.local` file created from a window, and in the global view one tab per instance instead of every instance's files one under the other.

## [0.23.0] - 2026-12-05

### For users

- **`AGENT_CONFIG: "read"`** on an agent's machine: the Configuration page shows fail2ban's files (secrets masked) and the jail pages their settings, but nothing can be changed there, even with `AGENT_WRITE`. The agent refuses changes itself; the central says what to set to allow them.

### Under the hood

- Agent hello carries `configWrite` (false for `read`, older agents: as `config`); `agentInfo.configWrite` in `/api/hosts`.

## [0.22.1] - 2026-12-05

### For users

- Sidebar: the separate GitHub link is gone; the GitHub icon now sits on the version line (BanviewR v0.22.x), which opens the changelog.
- Configuration page of an agent instance without `AGENT_CONFIG`: it says why the files are not shown and what to set on the agent's machine, instead of a bare "no rights" error.

## [0.22.0] - 2026-12-05

### For users

- **Blocklists through an agent:** with `AGENT_BLOCKLISTS: "true"` next to `AGENT_WRITE` on the agent's machine, the Blocklists page of that instance works as for a local one (download lists, manual list, direction in, out or both). Lists are checked on the central, sent to the agent in chunks and swapped in whole into its firewall, in its own ipsets `bvr-ag-<id>`: a central on the same machine keeps its lists.
- The agent checks every entry again against its own machine: its LAN, its DNS servers, its own addresses and the central's are never blocked. A manual entry protected there is refused with the reason.
- When an agent comes back (restart, reboot, network cut), its lists are loaded again from the local copy and the ones removed meanwhile go. With the switch off again, or the agent refused by the central (instance removed), the agent removes its lists instead of leaving them unmaintained.
- Without the switch, the Blocklists page of an agent instance says what to set on its machine.
- Windows open with the first field focused, not the close button.
- The GeoIP automatic update box follows the click at once.
- The agent text on the Instances page tells about `AGENT_WRITE`, `AGENT_CONFIG` and `AGENT_BLOCKLISTS`.

### Under the hood

- Agent protocol 0.22.0: methods `blocklistStage`, `blocklistLoad`, `blocklistAdd`, `blocklistRemove`, `blocklistDirection`, `blocklistDrop`, `blocklistKeep`, `blocklistsHolding`, refused by the agent without `AGENT_BLOCKLISTS`, and the changes without `AGENT_WRITE`. Set names are checked on both sides (`bvr-bl-<id>` only), at most 500,000 entries waiting on the agent at once.
- An older agent is told to update to 0.22.0 for blocklists.

## [0.21.0] - 2026-12-05

### For users

- **Notifications per jail:** each destination can be limited to some jails, with a **Filters** button on its row (or when creating it). Bans and actions of other jails are not sent there.
- **Active hours:** each destination can be limited to a time range in the admin's time zone, crossing midnight if needed (22:00 to 07:00). Outside it nothing is sent; the bans stay in the history.
- **Signed webhooks:** a generic webhook can sign each request. The secret is made by BanviewR and shown once; requests carry `X-BanviewR-Timestamp` and `X-BanviewR-Signature` (HMAC-SHA256 of `timestamp.body`), so the receiver can tell they come from BanviewR and refuse a replayed one. The secret can be renewed or removed; it never comes back through the API. README section Notifications has a check in a few lines.
- The table of destinations says, for each one, its jails, its hours and whether it is signed.

### Under the hood

- Migration `0016`: `jails`, `active_from`, `active_to`, `timezone` and `secret` on `webhooks`. Existing destinations keep every jail, at any time, unsigned.
- `POST /api/webhooks/:id/secret` (admin session, rate limited, audited as `webhook.secret`).

## [0.20.1] - 2026-12-05

### Under the hood

- Same code as 0.20.0, released again: the `v0.20.0` tag was put on the 0.19.0 commit by mistake, and no 0.20.0 image was built. Use 0.20.1.

## [0.20.0] - 2026-12-05

### For users

- **Instances:** "+ New instance" and "+ Add an agent" buttons at the top open a window, as does changing an instance; the page keeps only the list. The agent's code and compose file show in the same window right after it is created.
- **Jails:** "Jails" and "Current bans" are two views, chosen at the top with their counts and remembered. "+ Ban an address" opens the ban form in a window.
- **GeoIP:** once a database is there, the button reads "Update". A new **Update automatically** box (off by default) keeps the DB-IP databases current: checked once a day, DB-IP asked only when a newer file is out (monthly), at most once a week, written to the audit log as an automatic download. A database from elsewhere (MaxMind) is never replaced.
- **Dashboard, simple view:** the worst addresses now sit next to the alerts, with bans per day and health below, so three columns fill evenly.

### Under the hood

- A shared `Modal` component (native `<dialog>`: focus kept inside, Escape closes, content mounted only while open).
- `PUT /api/geoip/auto-update` (admin session only), and `autoUpdate` in `GET /api/geoip`.

## [0.19.0] - 2026-12-05

### For users

- **Blocklists in IPv6:** downloaded lists, your own list, the address page and the `block` MCP tool take IPv6 addresses and networks. Each list gets a second ipset (`bvr-bl-<id>-6`) with ip6tables rules. Link-local and unique local ranges are left out, and so are IPv6 networks wider than a /20. If the IPv6 part cannot load (no ip6tables, IPv6 off), the IPv4 part stays in force and the list says why. Spamhaus DROP IPv6 is in the list of known lists.
- **Outbound blocking:** each list blocks inbound (traffic from its addresses, as before), outbound (this machine and its containers can no longer reach them) or both. Changed on the list's row; the rules move at once, nothing left behind.
- **Containers covered:** when Docker's `DOCKER-USER` chain exists, the same rules go there too, so published container ports and containers' own traffic are blocked as well.
- **Start without network:** the last download of each list is kept on disk (`data/blocklists/`). On start a list loads from it when it is less than 6 hours old, without asking its site again, and falls back to it when the site does not answer, saying so on the list. The copy goes with the list.
- The machine's DNS servers (`/etc/resolv.conf`) are never put in a list, like the private ranges: blocking one outbound would cut name resolution, and the list downloads with it.
- The lists table shows how many entries are IPv6 and the date of the local copy.

### Under the hood

- One parser for IPv4 and IPv6 (`server/ipRange.ts`), without backtracking regexes, writing entries as the firewall does.
- Migration `0015`: `direction` and `entries6` on `blocklists`. Existing lists keep blocking inbound.
- Tests no longer write to `./data`: Vitest sets `DATA_DIR` to a scratch folder.

## [0.18.0] - 2026-12-05

### For users

- **One look for every message of the app:** an icon, a title and a colour per kind (done, failed, information, warning), a bar showing the time left that stops while the pointer or the keyboard is on the message, errors kept longer (10 s) than successes (4 s), the same message counted (×2) instead of stacked, five at most on screen.
- Every action now says it worked: blocklists turned on, off, reloaded or deleted, notification channels turned on, off or deleted, profile picture saved or removed, sessions closed. A new API token or agent code warns to copy it now. A jail setting applied live only (not kept across reloads) is a warning, no longer an information.
- "Close all other sessions" asks for a second click, like the other irreversible buttons.

## [0.17.0] - 2026-12-05

### For users

- **Jail settings, filter test and config editor through an agent.** Settings and the filter test work with any agent from this version; reading fail2ban's files and changing anything also need `AGENT_CONFIG: "true"` on the agent's machine (and `AGENT_WRITE` for changes). The Instances data says whether an agent allows it; an older agent is told to update.

### Fixed

- The filter test skipped the last pasted line when it did not end with a newline (`fail2ban-regex` waits for it): a single pasted line was never tested.

### Security

- `AGENT_CONFIG` is a second switch, off by default, decided on the agent's machine only: the agent refuses config calls without it and checks every file again itself (allowed keys, no action, no path), whatever the central sends.
- Secrets in jail files (API keys, passwords, tokens, also inside action parameters) are masked before leaving the machine, through the web or an agent; a file holding a masked value cannot be saved. Reading a file's content asks the password again when the sign-in is not recent.
- The config parser no longer uses regexes that could slow down on a long crafted line: one pass per line.
- A config file's content is not written in full to the agent's log, only its length.

### For developers

- Agent methods `jailSettings`, `configWritable`, `testFilter`, `configFiles`, `readConfigFile`, `setJailSettings`, `writeConfigFile` (`AGENT_CONFIG_VERSION` 0.17.0), hello field `config`, `agentConfigMethods`. Per-call timeout in the hub (30 s filter test, 90 s config changes). `agent.config` in host rows. `writeConfigFile` takes who asked.

## [0.16.0] - 2026-12-05

### For users

- **Config editor** (Configuration in the menu, admins in a signed-in session): reads `jail.conf`, `jail.local`, `jail.d/` and `filter.d/`; creates, edits and removes the `.local` files of `jail.d` and `filter.d`. Each save checks the file, runs `fail2ban-client -t` (and `fail2ban-regex` for a filter), reloads fail2ban and checks no jail was lost; otherwise the old file is put back. A removed file is renamed `.removed-<time>`, never deleted.
- `docker-compose.yml` now mounts `/etc/fail2ban/jail.d` and `/etc/fail2ban/filter.d` read-write by default, so jail settings and edited files survive fail2ban reloads and restarts. With `READ_ONLY`, add `:ro` to these two lines.

### Fixed

- Starting a stopped jail, and any full reload, reported success when fail2ban's client could not read the config (it exits 0): the error is now shown, with what to mount when it is a log file the container cannot see. `docker-compose.yml` and `docker-compose.agent.yml` mount `/var/log` read-only for that.

### Security

- Actions stay out of the editor: `action.d/` is not listed as editable, and a `jail.d` file may only set the keys that decide what gets banned, without shell characters in their values. `action`, `banaction`, `ignorecommand`, `port`, `destemail`, `bantime.formula` and the like end up in commands fail2ban runs as root.
- Editor routes refuse API tokens, ask the password again when the sign-in is not recent, accept checked file names only, never follow a link, and write to the audit log (`config.write`, `config.remove`).

### For developers

- Connector methods `configFiles`, `readConfigFile`, `writeConfigFile` (null sets the file aside); refused by agents and in read-only mode. Routes `GET /api/hosts/:hostId/config/files`, `GET|PUT|DELETE /api/hosts/:hostId/config/file`.

## [0.15.0] - 2026-12-05

### For users

- **A page per jail** (click its name on the Jails page): bans now, failures and **Unban all**; `bantime`, `findtime` and `maxretry` (admins); the allow list `ignoreip`, add and remove (admins); a **filter test** that runs pasted log lines through the jail's filter, or a failregex of your own, with `fail2ban-regex`, and shows which lines match.
- Settings apply at once and are kept across fail2ban reloads in BanviewR's own `jail.d/zz-banviewr.local` when `/etc/fail2ban/jail.d` is mounted read-write (new commented line in `docker-compose.yml`); otherwise the page says they are live only. `jail.conf`, `jail.local` and your files are never touched.
- Ban for a chosen time, shorter than the jail's bantime (10 minutes to 7 days): fail2ban has no per-ban length, BanviewR unbans it on time. Longer is refused with a pointer to My list.

### Security

- A typed failregex must hold an address tag and look like neither a path nor a filter name: `fail2ban-regex` would otherwise read any file of the machine.

### For developers

- Connector methods `jailSettings`, `configWritable`, `setJailSettings`, `unbanMany`, `testFilter`; agents refuse settings and the filter test for now, and unban all one address at a time. Routes `GET|PATCH /api/hosts/:hostId/jails/:jail/settings` (`admin` to change), `POST .../unban-all`, `POST .../filter-test` (`write`), `duration` on `POST .../ban`. Table `timed_unbans` (migration 0014), swept every minute. Audit actions `jail.settings`, `jail.unbanall`.
- Checked on the test VM: live change, `persistable` false with the read-only mount; with `jail.d` writable, the drop-in written and kept by a full fail2ban reload; ignoreip add and remove; unban all; timed ban refused past the bantime; filter test and a broken regex.

## [0.14.0] - 2026-12-05

### For users

- **My list**, a blocklist of your own on each instance (Blocklists page): add one address or network, paste a list (one per line, or separated by spaces, commas or semicolons, `#` for comments) or import a text file, with a comment and an expiry (1 day to 1 year, or never). Entries reach the firewall at once, are stored in BanviewR and put back on each start; search and remove them one by one. Private ranges, your own address, signed-in users and networks wider than /8 are refused, each with its reason. Operators can use it, like a ban.
- Address page: which blocklists of the instance hold the address, and **Add to my list** or **Remove** in one click.
- MCP: `blocklist_check` (read) and `block` (write, through the Approvals page unless the token runs changes directly).

### For developers

- `blocklist_entries` table and `blocklists.kind` (`url` or `manual`), migration 0013. Routes `GET /api/hosts/:hostId/blocklists/manual`, `POST .../manual/entries`, `DELETE .../manual/entries/:id` (`write`, tokens allowed), `GET /api/hosts/:hostId/ips/:ip/blocklists` (`read`). Connector methods `addToBlocklist`, `removeFromBlocklist` (`ipset restore -exist`) and `blocklistsHolding` (`ipset test`). Expired entries are swept every minute (audit action `blocklist.expire`). Approval action `block`.
- Checked on the test VM: entries in the ipset with one DROP rule, the set rebuilt on start after being lost, removed with the list.

## [0.13.0] - 2026-12-05

### For users

- Human approval for MCP changes: a ban, unban or jail action asked by an AI through MCP now waits on a new **Approvals** page (badge in the menu, notification on the channels set for actions) until a person accepts or refuses it. Accepted, it runs as that person; with no decision it expires after 15 minutes. The AI's reason is shown quoted, as data.
- GitHub link with its icon in the menu, under API documentation.
- API tokens: new "Run without approval" option, off by default, for a trusted script that must act at once. Tokens with it show a red badge.

### Upgrade note

- Existing tokens get the default: their MCP changes now wait for approval. Create a new token with "Run without approval" for a script that must keep acting alone.

### For developers

- `approvals` table (migration 0012) and `api_tokens.mcp_direct_write`. Routes `GET /api/approvals`, `POST /api/approvals/:id/approve|refuse` (signed-in session, `write`, refused in read-only mode). MCP: write tools take an optional `reason` and answer `status: "pending"` with an `approvalId`; new `approval_status` tool. Audit actions `approval.request`, `approval.approve`, `approval.refuse`.

## [0.12.2] - 2026-12-05

### For users

- Real country flags (SVG) next to every country: addresses, bans, live feed, statistics, dashboard and address page. Windows showed two letters instead of the emoji flags.

### Privacy

- The flags come from `flag-icons` (MIT) and are bundled: BanviewR serves them itself, each one only when it is shown, and nothing is fetched elsewhere. A country without a flag shows its code.

## [0.12.1] - 2026-12-05

### For users

- The menu shows the running version under API documentation, linked to this changelog on GitHub.
- Preferences uses the window's width: its cards sit in columns instead of one long column.

## [0.12.0] - 2026-12-05

### For users

- Two-factor sign-in (TOTP). Preferences, Two-factor sign-in, Turn on: scan the QR code with an authenticator app (Aegis, Google Authenticator, Bitwarden...), type the code it shows, and write down the ten recovery codes, shown once. Signing in then asks the password, then the 6 digit code; a recovery code works once instead, for a lost phone.
- With a code you can get new recovery codes or turn it off; Preferences shows how many recovery codes are left.
- Users (admin): a 2FA badge, and Remove 2FA for someone who lost both phone and recovery codes. The command-line password reset also turns it off.

### Security

- The password alone opens a 5 minute challenge, not a session. Five wrong codes end it, and wrong codes count like wrong passwords for the account and address lockouts. Each code works once (the last 30 s step is kept), one step of clock drift either way.
- Turning it on signs out the other sessions; turning it off and new recovery codes need a code and the password typed lately. Recovery codes are stored as SHA-256, and every step is in the audit log.
- The QR code is drawn on the server (`uqr`, no dependency), so the secret never goes to a QR service. TOTP itself is written on `node:crypto` and checked against the RFC 6238 test vectors.

### API

- `POST /api/auth/login` returns `{ user, challenge }`: with two-factor, `user` is null and `challenge` goes to `POST /api/auth/login/code` with the code. New `GET /api/auth/totp`, `POST /api/auth/totp/setup|enable|disable|recovery-codes`, `DELETE /api/users/:id/totp`, error code `INVALID_CODE`, and `totp` in user objects.

## [0.11.2] - 2026-12-05

### For users

- Every page starts at the same place next to the menu: on very wide screens the content was centred, so it moved sideways when switching between pages.

## [0.11.1] - 2026-12-05

### For users

- Wider layout: every page uses the window's width (it was capped at 1024 px), up to a comfortable limit on very wide screens.
- Cards of uneven height (simple dashboard) are packed in columns, with no empty space under the short ones; on Statistics, the top addresses table sits in a card like its neighbour.
- Tables keep each cell on one line and scroll sideways on a narrow window; the actions column only takes the room it needs. The audit log detail still wraps.
- Jails: four cards per row on very wide screens.

## [0.11.0] - 2026-12-05

### For users

- Ban, unban and jail actions through an agent. Set `AGENT_WRITE: "true"` in the agent's `docker-compose.yml` (a commented line is there) and restart it: the central can then ban, unban, start, stop and reload jails on that machine, like on its own. Without it the agent stays read-only and the UI hides those actions. Only the agent's machine decides, never the central.
- The Instances page says whether each agent allows changes.

### Security

- Both sides keep a trace: the central's audit log as for any change, and the agent's own log with who asked (`docker logs banviewr-agent`). The agent checks every call again (jail name, address, no network wide enough to cut the machine off, known jail action) and refuses changes on its own when `AGENT_WRITE` is off. `READ_ONLY=true` on either side wins.
- Blocklists are refused on an instance reached through an agent, now from the start (they used to be stored, then failed to load).

### API

- Agent protocol: write methods `ban`, `unban`, `jailAction`, each with who asked. An older agent never says it allows changes, so the central does not send them.

## [0.10.0] - 2026-12-05

### For users

- Read-only mode: `READ_ONLY=true` in the container environment lets you look without touching anything. BanviewR then never changes fail2ban or the firewall: bans, unbans, jail start, stop and reload, blocklists and the embedded fail2ban are refused, the actions disappear from the web UI and a banner says why. Reading stays complete (jails, bans, history, statistics, map, firewall audit). Only the environment lifts it, never the UI.

### Security

- The lock sits in the fail2ban connector itself, so every caller is covered: routes, MCP (HTTP and stdio, whose write tools are also hidden) and background tasks (blocklist reloads are not started). Routes that change fail2ban answer `READ_ONLY` before reaching it.

### API

- New error code `READ_ONLY`; `GET /api/health` returns `readOnly`; the embedded mode status can be blocked by `READ_ONLY`.

## [0.9.2] - 2026-12-05

### Documentation

- README: a clearer opening line, saying what BanviewR does and for whom.

## [0.9.1] - 2026-12-05

### Changed

- Release image built on native runners, one per platform (`ubuntu-latest` for amd64, `ubuntu-24.04-arm` for arm64) instead of arm64 under QEMU, then merged into one multi-arch image tagged `X.Y.Z`, `X.Y` and `latest`. Pull requests only check that amd64 builds. Same layout as the author's other projects.

### Documentation

- README: status and roadmap brought up to date (v0.1 to v0.9 done, what comes next).

## [0.9.0] - 2026-12-05

### For users

- All instances: the sidebar picker gets an **All instances** entry. Dashboard, Statistics, Addresses, Live and the address page then cover every machine at once: jails are named `<instance>/<jail>` so two machines' `sshd` stay apart, and an address banned on several machines counts once in the repeat offenders. Jails, Firewall and Blocklists show each instance in turn. An instance whose fail2ban does not answer is named in a warning instead of breaking the page.
- Main instance: on the Instances page an admin can make one instance the main one (the fail2ban that guards the network). It is listed first everywhere and the app opens on it.
- Each instance is labelled _this server_ or _agent_, in the picker and on the Instances page.
- The chosen instance is remembered in this browser, a reload no longer goes back to the first one.

### API

- `GET /api/all/stats`, `/api/all/history`, `/api/all/threats`, `/api/all/bans`, `/api/all/jails`: the per-instance reads over every instance the caller may see (tokens limited to some instances only get those). Rows carry `hostId` (`hostIds` for threats); `bans` and `jails` add `unreachable`.
- `PUT /api/hosts/:hostId/primary` (admin session, audited) makes an instance the main one; instances carry `primary`, and `GET /api/hosts` lists the main one first, then this server's, then the agents.

## [0.8.2] - 2026-12-05

### Fixed

- The Docker health check asked `127.0.0.1` whatever `HOST` said: a server bound to its LAN address (behind a reverse proxy on another machine) was reported `unhealthy` while it worked. The check now follows `HOST` (a wildcard bind is reached on loopback, an IPv6 address gets brackets).

### Documentation

- README: running behind a reverse proxy on another machine (`HOST`, `TRUST_PROXY`, WebSocket upgrades for agents).

## [0.8.1] - 2026-12-05

### Security

- Dependencies updated, `npm audit` back to 0: `minimatch` 11.0.10 (high), `glob` 14.0.7, `@hono/node-server` 2.1.11 and `cross-spawn` 7.1.2 (critical, Windows only, pulled by the MCP SDK and `cross-env`). The CI failed on every Dependabot pull request because each one fixed a single package.

### Changed

- `i18next` 27 and `react-i18next` 18 (the French fallback was already explicit), Fastify 5.12.8, better-sqlite3 13.2, ws 8.23, Vite 8.4, Vitest 5.1, Biome 2.6.9 and other minor updates. CI actions `docker/login-action` 4.8.0 and `sonarqube-scan-action` 8.5.1.

## [0.8.0] - 2026-11-05

### For users

- Agents: the fail2ban of another machine in the same BanviewR, read-only. Instances, "Add an agent" gives a one-time code (15 minutes) inside a ready `docker-compose.yml`; the agent, started on the other machine, connects out to this server over an encrypted WebSocket, with no port to open on its side. Jails, current bans, history, statistics and firewall audit then work as for a local instance. Ban, unban, jail actions and blocklists are refused on agent instances.
- Instances shows for each agent whether it is online, its version and when it was last seen, with a "New code" button to enrol it again.

### Security

- The enrolment code works once and is traded for a secret per agent; only their hashes are stored. A new code or removing the instance cuts off the old secret. The agent refuses plain `http://` unless `AGENT_ALLOW_INSECURE=true`. Enrolment and connection are rate limited and audited.

### API

- `POST /api/agents` (admin, password confirmed) creates an agent instance and its code, `POST /api/agents/:hostId/code` gives a new code, `POST /api/agents/enroll` and the WebSocket `GET /api/agents/connect` are for the agent. Instances gain the mode `agent`, an `agent` field (online, version, last seen) and the status error `AGENT_OFFLINE`.

## [0.7.1] - 2026-11-05

### Fixed

- Trends (dashboard and Statistics) no longer compare with a window the history does not cover: a new instance, or one whose fail2ban had purged its older bans, showed rises like +59733 %. They now say there is no comparison.
- Jail colours go to the busiest jails of the last year, whatever their names, and stay the same on every page. Custom jails such as `npm-4xx` were gray while smaller stock jails took the colours. The palette has six colours instead of four.
- An instance with no socket at its path (a copy of a fail2ban database read on its own) shows "history only, no socket" in a neutral badge instead of a red "fail2ban-client missing".

### API

- `/api/hosts/:hostId/stats` gains `firstBanAt` (oldest ban kept) and `slots=false` to leave out the hourly slots. The status error `NO_SOCKET` is new.

## [0.7.0] - 2026-11-05

### For users

- Embedded fail2ban, lockout guards. Starting it opens a window first that says what will change: VM or bare metal, whether the container shares the host network (bans only protect the machine when it does), what is never banned, and the command to undo it. The password must have been typed in the last 10 minutes.
- Every start is a 10 minute trial: without a confirmation from the Instances page it stops on its own and removes its rules, and a container restart during the trial leaves it off. The expiry is written to the audit log.
- The public address of the admin who starts it is added to the never-banned list (private addresses already are).

### API

- `POST /api/embedded/confirm` keeps a trial start. `/api/embedded` responses carry `callerIp`, and the status gains `trialUntil`, `trustedIp`, `machine` and `hostNetwork`, plus the stop reason `TRIAL_EXPIRED`.

## [0.6.1] - 2026-11-05

### Fixed

- Jail filters read from the configuration now resolve fail2ban variables such as `%(mode)s` (from the jail, then `[DEFAULT]`): the stock `sshd` jail shows `sshd[mode=normal]` instead of `sshd[mode=%(mode)s]`.
- Attack types group bans by filter name without its options, so `sshd` and `sshd[mode=normal]` add up instead of showing twice.

## [0.6.0] - 2026-11-05

### For users

- Jails page: cards from the mockup, the default view (the table stays one click away, remembered per browser). Each card shows the colour of the jail, bans now and over 24 hours, an hourly sparkline, maxretry, findtime, bantime and filter, and the reload, stop or start buttons.
- Statistics: the bans tile shows the change against the previous period of the same length (7, 30 and 90 days), and a new "Attack types (filter)" card adds up the bans of jails that share a fail2ban filter.
- Bar charts keep their bars at most 48 px wide, so a few days on a wide card no longer draw slabs.

## [0.5.0] - 2026-11-05

### For users

- Go to a page with Ctrl K (Cmd K) or the "Go to" button of the menu: type part of a page name, case and accents do not count, or an IP address to open its page on the chosen instance.
- Menu badges for what waits on the chosen instance: critical addresses of the last 24 hours on Addresses, issues of the last firewall audit on Firewall (no audit is run for it), a dot on Live when a ban is less than 5 minutes old. A folded group takes the colour of what waits inside; in the rail the badges become dots.

## [0.4.0] - 2026-11-05

### Security

- Sensitive admin changes ask the password again when it was last typed more than 10 minutes ago: create, change or delete an account, create an API token. The confirmation has the same lockout as signing in (5 failures).
- A password chosen by an admin (new account, reset) must be replaced at the first sign-in: the server refuses everything else until then, and the new password must differ from it.
- Accounts can be disabled: their sessions are signed out, the tokens they created are revoked, and signing in is refused (said only to someone who typed the right password). Nobody can disable or demote their own account, nor the last enabled admin.

### For users

- Preferences lists the sessions of your account (browser, system, address, date) and signs out one of them or all the others.
- Forgotten password: `docker exec -it banviewr node --import tsx server/cli.ts reset-password <username>` prints a one-time password, to be replaced at the next sign-in. New README section "Accounts".

### For developers

- New error codes `REAUTH_REQUIRED`, `PASSWORD_CHANGE_REQUIRED`, `ACCOUNT_DISABLED`. `POST /api/auth/confirm` types the password again; the web app asks it in a dialog and sends the refused call again.
- `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id`, `POST /api/auth/sessions/revoke-others`. `PATCH /api/users/:id` takes `disabled`. User info gains `mustChangePassword`, user rows `disabledAt`.
- Routes declare `recentAuth: true` (password typed lately) or `passwordPending: true` (open while a password change is due).

## [0.3.0] - 2026-11-05

### For users

- Profile pictures: initials in a colour of their own by default, or a PNG, JPEG or WebP picture chosen in Preferences. The browser crops it to a 256 px square and encodes it again, which drops its metadata (camera, location). It shows in the menu and in the user list, where an admin can remove someone's picture.
- New sidebar menu: icons, quiet group titles that fold (Administration folded at first, the group of the page on screen stays open), the signed-in account at the bottom with sign-out, and a button that shrinks the menu to an icon rail. Folds and rail are remembered per browser.

### Security

- Pictures are checked from their first bytes on the server (PNG, JPEG or WebP only, never SVG), 256 KB at most, uploaded from a signed-in session only, and served with their own type and a `sandbox` content security policy.

### For developers

- `POST` and `DELETE /api/auth/avatar` (session only), `GET /api/users/:id/avatar` (the picture itself, the one route without the JSON envelope), `DELETE /api/users/:id/avatar` (admin session). `avatarAt` in the user info tells when the picture was set, `null` for initials.

## [0.2.2] - 2026-11-05

### Security

- Accounts can only be managed from a signed-in session: `/api/users` refused API tokens with the `read` or `write` scope, but accepted an `admin` token, so a stolen admin token could create an admin account that outlived the token's revocation. Scripts that managed accounts with a token now get `FORBIDDEN`, as token management already did.

### For users

- New `operator` role, between read-only and admin: bans, unbans, starts, stops and reloads jails, without access to the administration pages. An admin moved to operator or read-only loses the tokens they created.

## [0.2.1] - 2026-11-05

### Fixed

- Bans unbanned less than a minute after they happened now reach the history: fail2ban deletes the bans of an address when it is unbanned, so BanviewR copies them first.
- Embedded mode: start, stop and reload of a jail failed ("fail2ban did not answer"), the client read the jail files from `/etc/fail2ban` instead of the embedded folder.
- Embedded mode: a jail started or reloaded from BanviewR gets the base `ignoreip` back at once, not up to a minute later.
- Embedded mode: IPv6 bans no longer fail on `DOCKER-USER` (and leave an empty ip6tables chain) when Docker does not manage ip6tables; they stay in `INPUT`. The `DOCKER-USER` action is now BanviewR's own `banviewr-docker-user`, next to the stock actions.

### For developers

- `GET /api/embedded`: `firewall.dockerUser6` tells whether Docker made an IPv6 `DOCKER-USER` chain.

## [0.2.0] - 2026-11-05

### For users

- Embedded fail2ban, first part of v0.2: when the machine has no fail2ban, an admin can start one inside the BanviewR container from the Instances page, and stop it. It comes back with the container once started, and stops for good when a host fail2ban shows up (never both at once). Its configuration and database live in `DATA_DIR/fail2ban/`, with loopback, private ranges and Docker networks always in `ignoreip`.
- Locked by default: it only starts inside a container and with `EMBEDDED_ALLOWED=true`.
- `docker-compose.embedded.yml` for embedded mode on a real host: host network, `NET_ADMIN` and `NET_RAW`, host logs and journal mounted read-only, the host's fail2ban socket folder mounted read-only to detect a host fail2ban. New README section "Embedded mode".
- The embedded fail2ban uses the host's firewall backend (iptables-nft, iptables-legacy or nftables), found on each start and shown on the Instances page.
- Bans also reach published container ports: when Docker's `DOCKER-USER` chain exists, every jail gets a second fail2ban action, `iptables-allports` on `DOCKER-USER`.
- A jail that sets its own `ignoreip` keeps the base ranges: they are added back on start and every minute.
- A host fail2ban that appears while the embedded one runs now sends a notification (to the destinations that send manual actions). A host socket folder replaced since the container started counts as a host fail2ban.
- Dashboard with two modes, switched at the top of the page and remembered in the browser. Simple: a few big figures, latest alerts, bans per day over 7 days, health rings, worst addresses, jails, and a one-word summary. Full: six figures with the trend against the 24 hours before, a threat band (addresses by how often they came back), bans per hour stacked by jail, share per jail, bans per day over 14 days, instances, top addresses, countries and network operators, latest bans.
- Each jail keeps the same color everywhere (sshd and recidive always first), checked for contrast and color blindness.
- Menu in four groups (Monitor, Act, Configure, Administration). The instance is chosen once in the sidebar and stays the same from page to page.
- Statistics page rebuilt: each chart has its own format switch, remembered in the browser. Bans over time per jail (bars, lines, table; per week past 120 days), share of each jail (bars, segment, donut, table), when the attacks hit (week x hour heatmap, 24 h clock, table), where they come from (map, bars, table), a year of bans day by day, top addresses and network operators.
- Addresses page: addresses that came back (banned twice or more in 24 h, 7 or 30 days), ranked by level (low to critical), with jails, first and last ban, whether they are banned now, a filter (address, country, operator, jail) and a shortcut to any address page.
- Live page: running bans read from fail2ban every 5 seconds, merged with the local history, bans per minute over the last hour, new bans since the page opened highlighted, pause button.

### For developers

- `GET /api/embedded`, `POST /api/embedded/start` and `POST /api/embedded/stop`: signed-in admins only (API tokens refused), rate limited, audited.
- `F2B_CLIENT` sets the fail2ban client command.
- `GET /api/embedded` returns `firewall` (`backend`, `dockerUser`), `null` before the first start. Host detection gains the reason `mount`. Notification event `embedded` (`state: stopped`, `reason: HOST_FAIL2BAN`, `found`).
- `/api/hosts/:hostId/stats`: `slots` are now split per jail (`{ at, jail, bans }`), and a new `orgs` list counts bans per network operator.
- Hand-written chart pieces in `web/components/charts.tsx` (stacked bars with tooltip, donut, ring, bar list, sparkline) and a `Segmented` switch in `web/components/ui.tsx`.
- More chart pieces: `LineChart`, `ShareBar`, `CellGrid` (heatmap and calendar), `Clock`; one sequential ramp shared with the world map. `usePersisted` (`web/persisted.ts`) remembers a choice per browser.
- `/api/hosts/:hostId/threats` rows (and the MCP threats tool) gain `firstBanAt`, the first ban inside the window.
- `npm run dev:embedded -- start|stop|logs`: BanviewR with its embedded fail2ban in a container with its own network namespace, for development. `scripts/dev-f2b-client.sh` lets a dev server on the host reach it without a local fail2ban.

## [0.1.1] - 2026-11-05

### Security

- `@fastify/static` 10.1.10, which brings `glob` 14.0.3 and `minimatch` 11.0.4: fixes the `glob` AbortSignal cancellation bypass (Dependabot alert 1) and the `minimatch` pattern denial of service. `npm audit` now reports no vulnerability.

## [0.1.0] - 2026-11-02

### For users

- Accounts: the first admin is created on first start (no default password), then sign-in with a session cookie valid 7 days, extended while in use.
- Roles: `admin` can change things, `viewer` can only read.
- An account is locked 15 minutes after 5 failed sign-ins (20 per IP address), also after a restart.
- API tokens for scripts and AI agents: scopes `read`, `write` or `admin`, optionally limited to some fail2ban instances (not with `admin`, which is global), optional expiry. The secret is shown once.
- Audit log of sign-ins and changes, with author and IP address.
- Usernames are case-insensitive: `Admin` and `admin` are the same account.
- Deleting an admin, or demoting it to viewer, revokes the API tokens it created.
- Each user picks the time zone used to show dates (default: the browser's).
- fail2ban instances: list with live status (connected and version, unreachable, client missing), add, edit and remove from the new Instances page. Removing an instance never touches fail2ban or its bans.
- Startup check for a fail2ban on the machine (socket, process, systemd service). The result and its reason show on the Instances page and in `/api/health`.
- Jails page: running and stopped jails with their settings, start and stop, ban and unban, reload, current bans, per instance. Banning your own address is refused, and so are very wide networks.
- Privacy promise: data stays local, no cloud, no subscription, no telemetry, nothing sent to a third party by default.
- New logo and favicon: a 3x3 grid with one banned cell and the `[banviewr]` wordmark. The favicon follows the browser's light or dark theme.
- API tokens can be limited to chosen instances from the token form.
- Ban history: every minute BanviewR copies new bans of each instance to its own database, so history survives fail2ban's purge. Stays local, removed with its instance, kept with no time limit for now.
- MCP server for AI agents, over HTTP (`/api/mcp`) and stdio, with API tokens: scopes, instance limits and audit log as in the API. Read tools for instances, jails, bans, history, stats and threats. Write tools stay hidden unless `MCP_WRITE=true`.
- API: `/api/hosts/:hostId/history` to search the ban history, `/api/hosts/:hostId/threats` for addresses banned several times.
- Statistics page: totals, bans per day and per hour in your time zone, most banned addresses, busiest jails, per instance and period. Works while fail2ban is down.
- API for each instance: jails with their status, ban and unban (IP or network), jail start, stop and reload, active and recent bans, ban statistics. Every action goes to the audit log, failed ones included.
- Web app: first admin setup page, sign-in page, app layout with sidebar (stacked on phones), user name, role and sign-out in the header.
- Preferences page: language (French or English), time zone with a live preview, password change.
- Notifications (toasts) for saved changes; an expired session sends you back to the sign-in page with a message.
- Admin pages: users (create, change role, reset password, delete), API tokens (create with scopes and expiry, secret shown once with a copy button, revoke, then delete), audit log (most recent first, load more).
- Interactive API documentation at `/api/docs/` (Swagger UI), linked from the sidebar, for signed-in users and `read` tokens.
- Geolocation from local databases: country and network operator next to banned addresses (Jails and Statistics pages), most banned countries. No address is ever sent to an online service.
- New admin page Geolocation: state of the country and ASN databases, one-click download of DB-IP Lite (CC BY 4.0) from download.db-ip.com, or drop your own `country.mmdb` and `asn.mmdb` (DB-IP Lite or MaxMind GeoLite2) in `data/geoip/`. Nothing is downloaded without that click.
- Ban history is kept 365 days by default, then purged (`BAN_HISTORY_DAYS`, `0` keeps everything): it holds personal data.
- AI agents (MCP) can no longer ban private, local or link-local addresses, networks that contain them, or an address a user is signed in from. Each refusal is written to the audit log.
- Blocklists page: public IPv4 lists (Spamhaus DROP, blocklist.de, CINS Army, GreenSnow, BruteForceBlocker, Tor exit nodes, Data-Shield, or any URL) loaded into an ipset dropped on input by an iptables rule, per instance. Added off; turning one on downloads it, then every 6 hours, and again after a restart of BanviewR (the kernel forgets them on reboot). Private ranges, addresses users are signed in from and networks wider than a /8 are left out. Signed-in admins only, every change in the audit log. Removing an instance removes its lists from the firewall.
- Firewall audit page: compares the bans of each jail with what iptables (nft and legacy), ipset and nftables really hold. Reports bans missing from the firewall, leftover entries, chains or sets no rule uses, ipsets with entries but no rule, and rules pointing to a missing ipset. Read-only, run on demand. Also in the API (`/api/hosts/:hostId/firewall`) and as the MCP tool `firewall_audit`. In Docker it needs the `NET_ADMIN` capability, now set in `docker-compose.yml`.
- Docker image and `docker-compose.yml` for external mode: host network, listens on 127.0.0.1, host fail2ban socket, database and configuration mounted, data in `./data`. The server now serves the built web app in production.
- Dashboard: per instance, its state, bans and addresses over 24 hours, active bans, addresses banned more than once in 24 hours with their origin, and the top countries. Works from BanviewR's history while fail2ban is down.
- MQTT notifications: an `mqtt://` or `mqtts://` (TLS) broker URL whose path is the topic, with optional username and password. Publishes the same JSON as the webhook (MQTT 3.1.1, QoS 0). The credentials are never returned by the API.
- Notifications (new admin page): send new bans and manual actions to a JSON webhook, Discord or Telegram. Off until an admin creates a destination; the page says what leaves the server. New bans are grouped per minute and old bans being imported send nothing. Test button, last send status, enable and disable.
- Address page: click an address on the Jails or Statistics page to see its country and network operator, its current bans (with unban) and its whole ban history, with first and last ban and the jails it hit.
- Errors the server answers (fail2ban down, invalid input) now show at once instead of after several silent retries.
- Ban map on the Statistics page: countries colored by number of bans, hover for details. Drawn by BanviewR itself, no map tiles or outside service.

### For developers

- `npm run release -- <x.y.z|patch|minor|major>`: sets the version in `package.json` and `package-lock.json` and dates the CHANGELOG section.
- A `vX.Y.Z` tag publishes the Docker image to GHCR (amd64 and arm64, workflow `release.yml`). The web app is built once on the runner's platform.

- SonarCloud analysis on pushes to `main` and on pull requests (`sonar-project.properties`, workflow `sonarcloud.yml`), skipped while the `SONAR_TOKEN` secret is not set.

- `SECURITY.md` (private vulnerability reports through GitHub) and `.github/dependabot.yml` (monthly grouped updates for Actions, npm and the Docker base image).

- `server/geoip.ts`: reads `DATA_DIR/geoip/{country,asn}.mmdb` with `mmdb-lib` (new dependency), picks up a new file within a minute without restart. `geo` (`{ country, asn, org }` or `null`) added to bans (`locatedBan`), history, threats and top addresses; `countries` added to ban statistics. Same in the MCP tools.
- `Dockerfile` (Node 22 on Debian trixie, fail2ban 1.1 client only, healthcheck on `/api/health`), CI job building the image (not published). In production the server serves `dist/` with `@fastify/static`, unknown non-API GET paths get `index.html`. CSP without `upgrade-insecure-requests` on the whole app, for plain HTTP on a LAN.
- Table `webhooks` (migration `0006`), `server/notifications.ts` (fire and forget, 10 s timeout, no redirects, errors kept in `last_error` without the URL). Routes `GET/POST /api/webhooks`, `PATCH/DELETE /api/webhooks/:id`, `POST /api/webhooks/:id/test`, signed-in admin only and audited. The URL path and the Telegram token are never returned. Discord messages cannot mention anyone, Telegram messages are plain text.
- `BAN_HISTORY_DAYS` (default 365): old `ban_events` are purged on each sync round, and the sync no longer imports bans older than the limit. `checkAgentBan()` in `server/jailOps.ts` holds the MCP ban rules.
- `GET /api/geoip` (read) and `POST /api/geoip/download` (admin session only, 3 per 10 minutes, audited as `geoip.download`).
- `web/world.json`: country outlines from Natural Earth 1:110m (public domain), built by `scripts/world-map.mjs`, lazy-loaded with the map.
- GitHub Actions CI on pull requests and on main: type check, Biome, tests, `npm audit` (high and above).
- Auth API: `GET /api/auth/status`, `POST /api/auth/setup`, `/login`, `/logout`, `/password`; `GET/POST /api/users`, `PATCH/DELETE /api/users/:id`; `GET/POST /api/tokens`, `POST /api/tokens/:id/revoke`, `DELETE /api/tokens/:id`; `GET /api/audit` (keyset pagination with `before`).
- Access control in one `onRequest` hook (`server/auth/access.ts`): each route declares `config.access` (`public`, `read`, `write`, `admin`), missing means `admin`. `sessionOnly` refuses API tokens. A `:hostId` route parameter is checked against the token's allowed instances.
- Sessions and API tokens stored as SHA-256 hashes only, passwords hashed with argon2id (`@node-rs/argon2`).
- CSRF: `SameSite=Strict` cookie plus an `Origin` check against `Host`/`X-Forwarded-Host` on every non-GET request without a Bearer token (login and setup included). Signing in replaces the session presented with the request.
- OpenAPI 3 document generated from the zod route schemas (`@fastify/swagger`), at `GET /api/docs/json`. Each operation lists its tag, `security` (Bearer and/or session cookie) and `x-access` level.
- Web: `Button` variants, `ConfirmButton` (two-click destructive actions), `Badge`, `Table`, `CheckboxField` in `web/components/ui.tsx`; `useFormatDateTime()` in `web/auth.ts`.
- `@fastify/helmet` security headers, `@fastify/rate-limit` (300/min per IP, 10/min on auth routes).
- New error codes: `CONFLICT`, `UNAUTHORIZED`, `FORBIDDEN`, `INVALID_CREDENTIALS`, `LOCKED`, `RATE_LIMITED`. Routes throw `AppError(code, message)`.
- `TRUST_PROXY` (default `loopback`): trusted proxies for client IP and protocol. The Vite proxy keeps `Host` and adds `X-Forwarded-For`.
- Web: TanStack Router (`web/router.tsx`, guards on `setup`, `login` and the signed-in layout), `api` client throwing `ApiError` with the code, `errorText()` translating error codes, `useCurrentUser()`/`useSignedIn()` in `web/auth.ts`.
- Web: i18next with `web/locales/{fr,en}.json` (French default and fallback, choice kept in the browser), test that both files have the same keys.
- Web: `formatDateTime(iso, timezone, lang)` in `web/dates.ts` for every date shown, Zustand `notificationStore` with `notify()` usable outside React, shared form components in `web/components/ui.tsx`.
- `PATCH /api/auth/preferences` (`timezone`: IANA name or `browser`), `users.timezone` (migration `0002_user_timezone`). Dates stay UTC ISO strings in the API, the web app converts them.
- Tables `api_tokens` and `audit_log` (migration `0001_auth`). Unique index on `lower(username)` (migration `0003_username_nocase`), lookups through `usernameIs()` in `server/db/queries.ts`. 14 auth tests.

- `server/config.ts`: environment validated by zod at startup, clear error and exit on invalid values. New variables `DATA_DIR`, `F2B_SOCKET`, `F2B_DB`.
- SQLite database `DATA_DIR/banviewr.db` with Drizzle ORM (WAL, foreign keys). Migrations in `server/db/migrations` (`npm run db:generate`), applied at startup.
- Tables `hosts` (local host seeded from `F2B_SOCKET`/`F2B_DB`), `users`, `sessions`, `login_attempts`, `settings`.
- `server/test-utils.ts`: in-memory database and app for tests. Tests for migrations and host seeding.
- `drizzle-kit` pulled a vulnerable esbuild, forced to `^0.25.0` through `overrides`.
- MIT license.
- Global error handling: validation errors, malformed JSON, unknown routes and crashes all answer `{ success: true, result: { ok: false, code, error } }` with HTTP 200. Codes `VALIDATION`, `BAD_REQUEST`, `NOT_FOUND`, `INTERNAL` (shared schema `apiErrorResult`). Internal error details are logged, never returned.
- Web `apiGet` throws an `ApiError` carrying the code when the result is `ok: false`.
- Graceful shutdown on `SIGINT`/`SIGTERM`: HTTP server closed, then the database.
- `npm run check`: type check, Biome and tests in one command.

## [0.0.1] - 2026-10-21

### For users

- First page at `http://<host>:5185`: shows whether the server is reachable, its version and uptime, refreshed every 5 seconds.

### For developers

- Project bootstrap, extracted from LogviewR v0.16.0 on a new stack: Fastify 5 + zod, React 19 + Vite, TanStack Query, Tailwind 4, Biome, Vitest.
- `npm run dev`: server with `tsx watch` on `127.0.0.1:3025`, web with Vite HMR on `0.0.0.0:5185`, `/api` proxied to the server.
- `shared/api.ts`: zod schema for the `{ success: true, result }` response format, shared by server and web.
- `GET /api/health`: `{ ok, version, uptime }`, response validated by its schema, kept out of the request log.
- Tailwind 4 theme with the GitHub-dark palette (`bg0`, `bg1`, `bg2`, `border`, `text`, `muted`, `ok`, `danger`).
- First Vitest test: `server/app.test.ts` (health route through `app.inject`).
