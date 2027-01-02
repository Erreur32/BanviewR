import { sql } from 'drizzle-orm';
import { blob, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { Role, Scope } from '../../shared/auth.ts';
import type { CloudflareEntry, CloudflareSources } from '../../shared/cloudflare.ts';
import { TAG_COLORS } from '../../shared/ipNotes.ts';
import type { MqttOptions } from '../../shared/notifications.ts';

const createdAt = () => integer('created_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`);

// A fail2ban instance driven by this UI: on this machine (external, embedded) or behind an agent.
// An agent row has empty paths, the agent knows its own.
export const hosts = sqliteTable('hosts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  mode: text('mode', { enum: ['external', 'embedded', 'agent'] })
    .notNull()
    .default('external'),
  socketPath: text('socket_path').notNull(),
  dbPath: text('db_path').notNull(),
  confPath: text('conf_path').notNull().default('/etc/fail2ban'),
  createdAt: createdAt(),
});

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    username: text('username').notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    role: text('role', { enum: ['admin', 'operator', 'viewer'] })
      .$type<Role>()
      .notNull(),
    // IANA time zone used to display dates, 'browser' follows the browser setting
    timezone: text('timezone').notNull().default('browser'),
    createdAt: createdAt(),
    lastLoginAt: integer('last_login_at', { mode: 'timestamp' }),
    // When the picture in avatars was set, null = initials. Also busts the browser cache.
    avatarAt: integer('avatar_at', { mode: 'timestamp' }),
    // Set when an admin chose the password (new account, reset): the user picks their own first
    mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(false),
    // A disabled account cannot sign in; its sessions and tokens are gone
    disabledAt: integer('disabled_at', { mode: 'timestamp' }),
    // Two-factor sign-in (TOTP, RFC 6238). The secret is set when the user starts the setup and only
    // counts once totpEnabledAt is set, after they typed a first code. Base32, as authenticator apps take it,
    // sealed with DATA_DIR/secret.key (auth/secretBox.ts).
    totpSecret: text('totp_secret'),
    totpEnabledAt: integer('totp_enabled_at', { mode: 'timestamp' }),
    // Last 30 s step accepted: a code read over a shoulder cannot be used a second time
    totpLastStep: integer('totp_last_step'),
  },
  // 'admin' and 'Admin' are the same account
  (t) => [uniqueIndex('users_username_nocase').on(sql`lower(${t.username})`)],
);

// Kept out of users so listing accounts never loads pictures
export const avatars = sqliteTable('avatars', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  // Found from the file's first bytes, never taken from the client
  type: text('type', { enum: ['image/png', 'image/jpeg', 'image/webp'] }).notNull(),
  data: blob('data', { mode: 'buffer' }).notNull(),
});

// id is the SHA-256 of the cookie token, the token itself is never stored
export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  ip: text('ip').notNull(),
  userAgent: text('user_agent').notNull(),
  // Last time the password was typed in this session: sensitive admin actions need it recent
  confirmedAt: integer('confirmed_at', { mode: 'timestamp' }),
  createdAt: createdAt(),
});

// One-time recovery codes for a lost authenticator, only their SHA-256; a used one is deleted
export const recoveryCodes = sqliteTable('recovery_codes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
});

// Between the password and the code: the right password opens a short challenge, not a session.
// id is the SHA-256 of what the browser holds, as for sessions.
export const loginChallenges = sqliteTable('login_challenges', {
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
  attempts: integer('attempts').notNull().default(0),
});

// Failed login tracking, keyed by auth/bruteForce.ts
export const loginAttempts = sqliteTable('login_attempts', {
  key: text('key').primaryKey(),
  count: integer('count').notNull(),
  firstAt: integer('first_at', { mode: 'timestamp' }).notNull(),
  lockedUntil: integer('locked_until', { mode: 'timestamp' }),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
});

// API tokens for scripts and MCP. Only the SHA-256 of the secret is stored.
// The agent behind a host row. Only hashes are kept: the enrolment code (one use, short-lived)
// is traded for the agent's own secret, which it sends on every connection.
export const agents = sqliteTable('agents', {
  hostId: integer('host_id')
    .primaryKey()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  secretHash: text('secret_hash').unique(),
  enrollHash: text('enroll_hash').unique(),
  enrollExpiresAt: integer('enroll_expires_at', { mode: 'timestamp' }),
  enrolledAt: integer('enrolled_at', { mode: 'timestamp' }),
  lastSeenAt: integer('last_seen_at', { mode: 'timestamp' }),
  // Where it last connected from: a public address means a machine outside the local network
  lastIp: text('last_ip'),
  // Last version and write switch the agent announced
  version: text('version'),
  writeEnabled: integer('write_enabled', { mode: 'boolean' }).notNull().default(false),
  // Docker image or single binary, as it last said (kept while it is offline)
  runtime: text('runtime', { enum: ['container', 'binary'] }),
  // Rights it last announced, kept to fill a new code's choices with the same
  configAccess: text('config_access', { enum: ['off', 'read', 'write'] }),
  blocklistsEnabled: integer('blocklists_enabled', { mode: 'boolean' }).notNull().default(false),
  logsEnabled: integer('logs_enabled', { mode: 'boolean' }).notNull().default(false),
  // Cut off by an admin: secret revoked, instance and history kept until a new code
  revokedAt: integer('revoked_at', { mode: 'timestamp' }),
  // Updates: turned on here by an admin, and allowed on the agent's machine (AGENT_AUTO_UPDATE)
  autoUpdate: integer('auto_update', { mode: 'boolean' }).notNull().default(false),
  autoUpdateAllowed: integer('auto_update_allowed', { mode: 'boolean' }).notNull().default(false),
  // Last look (agent connected and allowed), last update done, last failure (NULL: none since)
  updateCheckedAt: integer('update_checked_at', { mode: 'timestamp' }),
  updatedAt: integer('updated_at', { mode: 'timestamp' }),
  updatedTo: text('updated_to'),
  updateError: text('update_error'),
});

export const apiTokens = sqliteTable('api_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  // First characters of the secret, shown in the UI to tell tokens apart
  prefix: text('prefix').notNull(),
  scopes: text('scopes', { mode: 'json' }).$type<Scope[]>().notNull(),
  // NULL = every instance, otherwise the allowed host ids
  hostIds: text('host_ids', { mode: 'json' }).$type<number[]>(),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  expiresAt: integer('expires_at', { mode: 'timestamp' }),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp' }),
  revokedAt: integer('revoked_at', { mode: 'timestamp' }),
  // MCP write tools run at once for this token. Off (the default): each change waits for a person
  // to approve it in the web app, so a model misled by what it read cannot act alone.
  mcpDirectWrite: integer('mcp_direct_write', { mode: 'boolean' }).notNull().default(false),
  // For an AI: refused by the whole REST API, so the approvals above cannot be walked around with a
  // plain HTTP call holding the same token
  mcpOnly: integer('mcp_only', { mode: 'boolean' }).notNull().default(false),
  // Addresses and networks the token is accepted from. NULL = anywhere
  allowedIps: text('allowed_ips', { mode: 'json' }).$type<string[]>(),
});

// A change asked through MCP, waiting for a person (approvals page) or decided. reason is the model's
// own words: shown as data, never trusted.
export const approvals = sqliteTable(
  'approvals',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    hostId: integer('host_id')
      .notNull()
      .references(() => hosts.id, { onDelete: 'cascade' }),
    tokenId: integer('token_id').references(() => apiTokens.id, { onDelete: 'set null' }),
    // Kept as text: the token may be revoked or deleted by the time someone decides
    tokenName: text('token_name').notNull(),
    action: text('action', { enum: ['ban', 'unban', 'start', 'stop', 'reload', 'block'] }).notNull(),
    jail: text('jail').notNull(),
    // The address or network of a ban or unban, null for a jail action
    target: text('target'),
    reason: text('reason'),
    status: text('status', { enum: ['pending', 'approved', 'refused', 'expired', 'failed'] })
      .notNull()
      .default('pending'),
    createdAt: createdAt(),
    expiresAt: integer('expires_at', { mode: 'timestamp' }).notNull(),
    decidedAt: integer('decided_at', { mode: 'timestamp' }),
    decidedBy: text('decided_by'),
    // Why an approved change did not go through
    error: text('error'),
  },
  (t) => [index('approvals_status').on(t.status)],
);

// Long-term copy of fail2ban's bans table, which fail2ban purges. fail2ban's rowids are not
// stable (VACUUM, purge), so a ban is identified by what it is.
export const banEvents = sqliteTable(
  'ban_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    hostId: integer('host_id')
      .notNull()
      .references(() => hosts.id, { onDelete: 'cascade' }),
    jail: text('jail').notNull(),
    ip: text('ip').notNull(),
    // Unix seconds, kept as a number for the SQL time buckets
    bannedAt: integer('banned_at').notNull(),
    bantime: integer('bantime').notNull(),
    failures: integer('failures').notNull(),
    // The site and path the ban was about, from fail2ban's matched lines: NULL not read yet (agent
    // before 0.54.0, or older row), '' read and none named (sshd)
    domain: text('domain'),
    path: text('path'),
  },
  (t) => [
    uniqueIndex('ban_events_identity').on(t.hostId, t.jail, t.ip, t.bannedAt),
    index('ban_events_host_time').on(t.hostId, t.bannedAt),
    // An address's history, and the site of each running ban
    index('ban_events_host_ip').on(t.hostId, t.ip, t.bannedAt),
  ],
);

// Every change made through the UI, the API or MCP
export const auditLog = sqliteTable('audit_log', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  at: createdAt(),
  actorType: text('actor_type', { enum: ['user', 'token', 'system'] }).notNull(),
  actorId: integer('actor_id'),
  actorName: text('actor_name').notNull(),
  hostId: integer('host_id').references(() => hosts.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  target: text('target'),
  ok: integer('ok', { mode: 'boolean' }).notNull(),
  detail: text('detail'),
  ip: text('ip').notNull(),
});

// Outgoing notifications, all created by an admin: nothing is sent while this table is empty.
// target holds a secret (webhook URL or bot token), never returned by the API.
export const webhooks = sqliteTable('webhooks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['generic', 'discord', 'telegram', 'mqtt'] }).notNull(),
  target: text('target').notNull(),
  chatId: text('chat_id'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  onBans: integer('on_bans', { mode: 'boolean' }).notNull().default(true),
  onActions: integer('on_actions', { mode: 'boolean' }).notNull().default(false),
  // Something broke, or works again: machine offline, firewall, blind jails, lists, Cloudflare
  onProblems: integer('on_problems', { mode: 'boolean' }).notNull().default(false),
  // Jails to tell about, [] for all; active hours in minutes after midnight in timezone, NULL for always
  jails: text('jails', { mode: 'json' }).$type<string[]>().notNull().default([]),
  activeFrom: integer('active_from'),
  activeTo: integer('active_to'),
  timezone: text('timezone').notNull().default('UTC'),
  // HMAC-SHA256 key for generic webhooks, NULL: not signed. Kept as is: it signs every request.
  secret: text('secret'),
  // MQTT options (QoS, retain, client id, TLS, discovery); NULL: a channel made before 0.49, defaults apply
  mqtt: text('mqtt', { mode: 'json' }).$type<MqttOptions>(),
  createdAt: createdAt(),
  lastSentAt: integer('last_sent_at', { mode: 'timestamp' }),
  // NULL: never sent, '': last send worked, otherwise the error
  lastError: text('last_error'),
});

// IP blocklists downloaded from a URL into an ipset dropped on input, per instance.
// Created disabled: nothing is downloaded until an admin enables one.
export const blocklists = sqliteTable('blocklists', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  hostId: integer('host_id')
    .notNull()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  // url: downloaded every 6 hours. manual: one per instance, its entries in blocklist_entries.
  kind: text('kind', { enum: ['url', 'manual'] })
    .notNull()
    .default('url'),
  // '' for a manual list (kept NOT NULL: dropping it would rebuild the table)
  url: text('url').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
  loadedAt: integer('loaded_at', { mode: 'timestamp' }),
  // Traffic the list blocks: in (from these addresses), out (to them), or both
  direction: text('direction', { enum: ['in', 'out', 'both'] })
    .notNull()
    .default('in'),
  // Entries in the firewall (IPv4 and IPv6, of which entries6 IPv6), and those left out
  // (private ranges, signed-in users, too wide)
  entries: integer('entries').notNull().default(0),
  entries6: integer('entries6').notNull().default(0),
  skipped: integer('skipped').notNull().default(0),
  // NULL: never loaded, '': last load worked, otherwise the error
  lastError: text('last_error'),
});

// What people added to a manual list by hand. The list in the firewall is rebuilt from here.
export const blocklistEntries = sqliteTable(
  'blocklist_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    blocklistId: integer('blocklist_id')
      .notNull()
      .references(() => blocklists.id, { onDelete: 'cascade' }),
    // An IPv4 address or network, written as the firewall holds it (203.0.113.0/24, 198.51.100.7)
    entry: text('entry').notNull(),
    comment: text('comment'),
    addedBy: text('added_by').notNull(),
    createdAt: createdAt(),
    // NULL: kept until removed
    expiresAt: integer('expires_at', { mode: 'timestamp' }),
  },
  (t) => [
    uniqueIndex('blocklist_entries_entry').on(t.blocklistId, t.entry),
    index('blocklist_entries_expires').on(t.expiresAt),
  ],
);

// A manual ban shorter than its jail's bantime: BanviewR unbans it at unbanAt (fail2ban has no
// per-ban duration). Dropped when the address is unbanned before.
export const timedUnbans = sqliteTable(
  'timed_unbans',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    hostId: integer('host_id')
      .notNull()
      .references(() => hosts.id, { onDelete: 'cascade' }),
    jail: text('jail').notNull(),
    target: text('target').notNull(),
    unbanAt: integer('unban_at', { mode: 'timestamp' }).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('timed_unbans_due').on(t.unbanAt)],
);

// The config library: jail.d and filter.d files kept on the central, each linked to the instances
// that should hold it. Nothing is written anywhere by itself: an admin pushes it, the page shows
// where a copy differs.
export const configTemplates = sqliteTable(
  'config_templates',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    dir: text('dir', { enum: ['jail.d', 'filter.d'] }).notNull(),
    // Always a .local: the name it is written under on each instance
    name: text('name').notNull(),
    content: text('content').notNull(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
  },
  (t) => [uniqueIndex('config_templates_file').on(t.dir, t.name)],
);

export const configTemplateHosts = sqliteTable(
  'config_template_hosts',
  {
    templateId: integer('template_id')
      .notNull()
      .references(() => configTemplates.id, { onDelete: 'cascade' }),
    hostId: integer('host_id')
      .notNull()
      .references(() => hosts.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('config_template_hosts_pair').on(t.templateId, t.hostId)],
);

// Groups of instances, for the library: a template linked to a group goes to each of its members
export const hostGroups = sqliteTable(
  'host_groups',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('host_groups_name').on(t.name)],
);

export const hostGroupMembers = sqliteTable(
  'host_group_members',
  {
    groupId: integer('group_id')
      .notNull()
      .references(() => hostGroups.id, { onDelete: 'cascade' }),
    hostId: integer('host_id')
      .notNull()
      .references(() => hosts.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('host_group_members_pair').on(t.groupId, t.hostId)],
);

export const configTemplateGroups = sqliteTable(
  'config_template_groups',
  {
    templateId: integer('template_id')
      .notNull()
      .references(() => configTemplates.id, { onDelete: 'cascade' }),
    groupId: integer('group_id')
      .notNull()
      .references(() => hostGroups.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('config_template_groups_pair').on(t.templateId, t.groupId)],
);

// Last firewall alignment seen per instance (firewallWatch.ts): a notification goes out when it changes
export const firewallAlignment = sqliteTable('firewall_alignment', {
  hostId: integer('host_id')
    .primaryKey()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  state: text('state', { enum: ['aligned', 'issues', 'unknown'] }).notNull(),
  // The critical and warning kinds, sorted: advice alone does not count as a change
  kinds: text('kinds', { mode: 'json' }).$type<string[]>().notNull().default([]),
  checkedAt: integer('checked_at', { mode: 'timestamp' }).notNull(),
});

// Last jail check of each instance (jailWatch.ts): the problems found, so a notification goes out
// when they change, not at each check
export const jailHealth = sqliteTable('jail_health', {
  hostId: integer('host_id')
    .primaryKey()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  // "blind:sshd", "stale:filter.d/sshd.conf", sorted
  issues: text('issues', { mode: 'json' }).$type<string[]>().notNull().default([]),
  checkedAt: integer('checked_at', { mode: 'timestamp' }).notNull(),
});

// What was last sent about each instance (problemWatch.ts): a problem goes out once when it appears and
// once when it ends, restarts of BanviewR included
export const hostProblems = sqliteTable('host_problems', {
  hostId: integer('host_id')
    .primaryKey()
    .references(() => hosts.id, { onDelete: 'cascade' }),
  // "offline", "bansMissing:sshd", "blocklist:name"
  problems: text('problems', { mode: 'json' }).$type<string[]>().notNull().default([]),
  // Its fail2ban answered once: one that never did is not a breakdown
  seen: integer('seen', { mode: 'boolean' }).notNull().default(false),
});

// Since when each dashboard warning is there (alertSince.ts)
export const alertSince = sqliteTable(
  'alert_since',
  {
    kind: text('kind').notNull(),
    // 0: about BanviewR itself, not one instance
    hostId: integer('host_id').notNull(),
    since: integer('since', { mode: 'timestamp' }).notNull(),
    // When it was no longer found, null while it is there
    goneAt: integer('gone_at', { mode: 'timestamp' }),
  },
  (t) => [primaryKey({ columns: [t.kind, t.hostId] })],
);

// Where bans are also sent at Cloudflare (cloudflareSync.ts): nothing leaves while this is empty or
// disabled. token is a secret, never returned by the API.
export const cloudflareTargets = sqliteTable('cloudflare_targets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  method: text('method', { enum: ['list', 'rules'] }).notNull(),
  scope: text('scope', { enum: ['account', 'zone'] }).notNull(),
  scopeId: text('scope_id').notNull(),
  token: text('token').notNull(),
  listName: text('list_name').notNull(),
  // Cloudflare's id of that list, NULL for access rules
  listId: text('list_id'),
  // Starts the comment of every block sent: only those are ever removed
  tag: text('tag').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  sources: text('sources', { mode: 'json' }).$type<CloudflareSources>().notNull().default([]),
  state: text('state', { enum: ['never', 'ok', 'held', 'full', 'waiting', 'error'] })
    .notNull()
    .default('never'),
  skipped: integer('skipped').notNull().default(0),
  held: integer('held').notNull().default(0),
  silentHosts: text('silent_hosts', { mode: 'json' }).$type<number[]>().notNull().default([]),
  cappedHosts: text('capped_hosts', { mode: 'json' }).$type<number[]>().notNull().default([]),
  lastSyncAt: integer('last_sync_at', { mode: 'timestamp' }),
  // Last time Cloudflare's own content was read, NULL: read it at the next round
  checkedAt: integer('checked_at', { mode: 'timestamp' }),
  // NULL: never sent, '': last round worked, otherwise the error
  lastError: text('last_error'),
  createdAt: createdAt(),
});

// What each target holds at Cloudflare from BanviewR, as last read or written
export const cloudflareEntries = sqliteTable(
  'cloudflare_entries',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    targetId: integer('target_id')
      .notNull()
      .references(() => cloudflareTargets.id, { onDelete: 'cascade' }),
    entry: text('entry').notNull(),
    sources: text('sources', { mode: 'json' }).$type<CloudflareEntry['sources']>().notNull(),
    // Unix seconds when its last ban ends, NULL: permanent or not known
    endsAt: integer('ends_at'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('cloudflare_entries_entry').on(t.targetId, t.entry)],
);

// Names given to allow list entries (ignoreip), which fail2ban cannot hold. entry: as formatRange writes it.
export const allowNames = sqliteTable('allow_names', {
  entry: text('entry').primaryKey(),
  name: text('name').notNull().default(''),
  // A public address of the people using this BanviewR: what a remote machine sees them with
  mine: integer('mine', { mode: 'boolean' }).notNull().default(false),
  createdAt: createdAt(),
});

// Labels people create to sort addresses (Office, Supplier...), shared by every page showing notes
export const ipTags = sqliteTable(
  'ip_tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    color: text('color', { enum: TAG_COLORS }).notNull(),
    createdAt: createdAt(),
  },
  // 'Office' and 'office' are the same tag
  (t) => [uniqueIndex('ip_tags_name_nocase').on(sql`lower(${t.name})`)],
);

// What people wrote about an address or a network, the same on every instance. entry: as allowKey writes it.
export const ipNotes = sqliteTable('ip_notes', {
  entry: text('entry').primaryKey(),
  comment: text('comment').notNull().default(''),
  updatedBy: text('updated_by').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).notNull().default(sql`(unixepoch())`),
});

export const ipNoteTags = sqliteTable(
  'ip_note_tags',
  {
    entry: text('entry')
      .notNull()
      .references(() => ipNotes.entry, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => ipTags.id, { onDelete: 'cascade' }),
  },
  (t) => [uniqueIndex('ip_note_tags_pair').on(t.entry, t.tagId)],
);
