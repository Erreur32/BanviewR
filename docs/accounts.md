# Accounts

- **Roles:** `viewer` looks, `operator` also bans, unbans and drives jails, `admin` also manages the app.
- **Sensitive changes** (create, change or delete an account, create an API token) ask the admin's password again when it was last typed more than 10 minutes ago. They are refused to API tokens.
- **Passwords chosen by an admin** (new account, reset) must be replaced at the first sign-in; nothing else works until then.
- **Disabling** an account signs it out, revokes the tokens it created, and refuses its sign-in until an admin enables it again. Nobody can disable or demote their own account, nor the last enabled admin.
- **Sessions:** each user sees the browsers signed in to their account in Preferences, and signs out the ones they do not recognise.
- **Two-factor sign-in:** each user can turn it on in Preferences: scan the QR code with an authenticator app (Aegis, Google Authenticator, Bitwarden...), type a first code, and keep the ten recovery codes shown once. After that, signing in asks the password, then a 6 digit code (or a recovery code, each usable once). Wrong codes count like wrong passwords for the lockout, a code works only once, other sessions are signed out when it is turned on, and turning it off or getting new recovery codes needs a code. The QR code is drawn by BanviewR itself: the secret never leaves the server, and is encrypted in the database with a key kept in `data/secret.key`: back that file up with the database, without it only recovery codes work. An admin can remove it from someone else's account (lost phone and recovery codes); API tokens do not use it.
- **Forgotten password:** there is no mail to send a link. Whoever has a shell on the server sets a one-time password, printed once, to be replaced at the next sign-in. It also turns two-factor sign-in off, the way back in for an admin who lost both phone and recovery codes:

```bash
docker exec -it banviewr node server/cli.ts reset-password <username>
```

---

[Back to the README](../README.md) · [All documentation](README.md)
