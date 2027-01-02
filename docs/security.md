# Security first

BanviewR drives the firewall of the machines it manages, so it is designed to be hard to misuse.

- **Local use first.** The server listens on `127.0.0.1` only. It is meant to be used from your own network. **To reach it from outside, use a VPN** (WireGuard, Tailscale, OpenVPN...) rather than publishing it on the internet. If you must publish it, put it behind a reverse proxy with HTTPS and an IP allow list.
- **Two-factor sign-in.** TOTP with any authenticator app, recovery codes shown once, the QR code drawn by BanviewR itself so the secret never leaves the server. Turn it on for every account.
- **No default password.** The first admin is created on first visit; passwords are hashed with argon2id, sessions and API tokens stored as hashes only, repeated failures lock the sign-in from that address, or from its whole `/64` for IPv6 (a stranger's wrong passwords never keep the owner out). Changing your password can revoke the API tokens you created, in case the old one leaked.
- **Least privilege.** Three roles (`viewer`, `operator`, `admin`), API tokens with `read`, `write` or `admin` scope and an optional limit to some instances. Sensitive changes ask the password again; accounts and tokens are managed from a signed-in session only.
- **Tokens cannot cut you off.** A ban asked with a token is refused for private addresses, those of signed-in users and very wide networks; it can be bound to the addresses it calls from (behind a proxy, set [`TRUST_PROXY`](installation.md#behind-a-reverse-proxy-trust_proxy)); a token refused or used past its rights is written to the audit log.
- **Everything is traced.** Each change (ban, unban, jail, configuration, user, token) goes to the audit log: who, what, on which instance, when, from which address, and whether it worked.
- **Fails closed.** A route without a declared access level is admin only; input is validated against a schema at the edge; errors never leak internal details.
- **Read-only mode** (`READ_ONLY=true`) to look before letting BanviewR change anything, which only the server's environment can lift, never the web interface.
- **Remote machines decide for themselves.** An agent is read-only by default; bans, configuration, blocklists and logs each need their own switch on the agent's machine, and the agent checks every request again.
- **Private.** No cloud, no account with us, no telemetry. Nothing reaches a third party unless an admin turns it on (see [Privacy](privacy.md)).

## Checked at every change

Each change to the code goes through automatic checks before it is merged: the tests, `npm audit`, CodeQL and SonarCloud on the code, Trivy on the Docker image. Releases are signed, and each file of a release carries a build attestation: see [Agents](agents.md#agent-without-docker).

To report a vulnerability, see [SECURITY.md](../SECURITY.md).

---

[Back to the README](../README.md) · [All documentation](README.md)
