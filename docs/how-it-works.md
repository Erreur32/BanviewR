# How BanviewR works

This page explains BanviewR in plain words. No knowledge of fail2ban's inner workings is needed.

## The idea in one minute

- Your server is attacked all day: robots try passwords, look for weak pages, knock on every door.
- **fail2ban** is the guard. It reads the server's logs, spots the addresses that misbehave and closes the door on them for a while. That is a **ban**.
- fail2ban works well, but it has no screen: everything is done by typing commands.
- **BanviewR is the screen.** It shows what the guard does, and gives you buttons to tell it what to do.

BanviewR does not replace fail2ban and does not ban by itself: fail2ban stays in charge.

## What happens when you open a page

1. BanviewR asks the fail2ban of your machine: who is banned right now, and by which rule?
2. It adds what it knows about each address: its country, its operator, how often it came back.
3. It shows the result as lists, charts and a map.

Nothing is guessed and nothing is stale: what you see is what fail2ban holds at that moment.

## What happens when you click a button

1. You click, for example **Unban**.
2. BanviewR passes the order to fail2ban.
3. fail2ban checks it and applies it. If it refuses, BanviewR puts things back as they were and shows you why.
4. BanviewR writes down who did what, and when, in its log of changes.

## A few words you will meet

| Word           | Meaning                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Ban**        | An address is shut out of the server for a while                                                                    |
| **Jail**       | One rule of the guard: what to watch (for example the SSH door), how many tries are allowed, how long the ban lasts |
| **Allow list** | Addresses that are never banned, such as yours                                                                      |
| **Firewall**   | The door itself: the part of the system that really blocks an address                                               |
| **Blocklist**  | A public list of known bad addresses, blocked before they even try                                                  |
| **Instance**   | One fail2ban, on one machine. BanviewR can follow several                                                           |
| **Agent**      | A small helper installed on another machine, so that its fail2ban shows up in your BanviewR                         |

## Where it runs

BanviewR is one program, started with Docker, on the machine to protect. Three cases:

| Your situation                   | What BanviewR does                                           | Guide                           |
| -------------------------------- | ------------------------------------------------------------ | ------------------------------- |
| The machine already has fail2ban | It drives that fail2ban                                      | [Installation](installation.md) |
| The machine has no fail2ban      | It brings its own                                            | [Embedded mode](embedded.md)    |
| You have several machines        | One BanviewR shows them all, each machine runs a small agent | [Agents](agents.md)             |

## Where your data goes

Nowhere. Everything stays on your machines: no online account, no subscription, nothing sent to us. The few features that talk to the outside are off until you turn them on: see [Privacy](privacy.md).

## Can I still use fail2ban by hand?

Yes. The rest of this page gives the details.

## How BanviewR stays in step with fail2ban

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

---

[Back to the README](../README.md) · [All documentation](README.md)
