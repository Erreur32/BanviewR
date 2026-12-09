import { z } from 'zod';

// fail2ban's own config files, as the config editor shows them. Only .local files in jail.d and
// filter.d can be written: the .conf files are the distribution's, action.d runs root commands.
export const configDir = z.enum(['', 'jail.d', 'filter.d']);
export type ConfigDir = z.infer<typeof configDir>;
export const EDITABLE_DIRS = ['jail.d', 'filter.d'] as const;

export const configFileName = z.string().regex(/^[A-Za-z0-9][\w.-]{0,80}\.(conf|local)$/, 'Invalid file name');
export const CONFIG_FILE_MAX = 256 * 1024;

export const configFileRef = z.object({ dir: configDir, name: configFileName });

export const configFile = z.object({
  dir: configDir,
  name: z.string(),
  size: z.number(),
  // A .local file in a folder BanviewR can write to
  editable: z.boolean(),
});
export type ConfigFile = z.infer<typeof configFile>;

export const configFilesResult = z.object({
  files: z.array(configFile),
  // Folders BanviewR can write to (mounted read-write)
  writable: z.array(z.enum(EDITABLE_DIRS)),
});

export const configWriteBody = configFileRef.extend({
  content: z.string().max(CONFIG_FILE_MAX),
});

// Several files of one folder written at once (content null: set aside), within one file's size
export const configBatch = z
  .array(z.object({ name: configFileName, content: z.string().max(CONFIG_FILE_MAX).nullable() }))
  .min(1)
  .max(100)
  .refine((files) => files.reduce((n, f) => n + (f.content?.length ?? 0), 0) <= CONFIG_FILE_MAX, 'Too large');

// jail.local made editable: each jail's editable keys copied to jail.d/<jail>.local, read after it,
// so fail2ban runs the same values. jail.local itself is left as it is.
export const splitJailLocalBody = z.object({
  // false: only the plan, nothing written
  apply: z.boolean(),
  // Only these jails; all the ones that can move when left out
  jails: z.array(z.string().max(80)).max(200).optional(),
});
export const splitJailLocalResult = z.object({
  jails: z.array(
    z.object({
      jail: z.string(),
      file: z.string(),
      // Keys copied to the new file, and keys left in jail.local only (actions and other root commands)
      keys: z.array(z.string()),
      kept: z.array(z.string()),
      // Why it cannot move, null when it can
      skipped: z.enum(['EXISTS', 'NAME', 'NO_KEYS']).nullable(),
    }),
  ),
  written: z.array(z.string()),
});
export type SplitJailLocalResult = z.infer<typeof splitJailLocalResult>;

// A .conf filter made editable: copied to the .local of the same name, which fail2ban reads after it
export const filterLocalBody = z.object({ name: configFileName.refine((n) => n.endsWith('.conf'), 'A .conf file') });

// A jail.d or filter.d file copied to other instances, as the .local of the same name. With
// filters, the filters a jail file names come along where the target has none of that name.
export const configCopyBody = z.object({
  from: z.object({ hostId: z.number().int().positive(), dir: z.enum(EDITABLE_DIRS), name: configFileName }),
  to: z.array(z.number().int().positive()).min(1).max(50),
  overwrite: z.boolean(),
  filters: z.boolean(),
});
export const configCopyResult = z.object({
  results: z.array(
    z.object({
      hostId: z.number().int(),
      ok: z.boolean(),
      // Files written there, filters first
      written: z.array(z.string()),
      code: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type ConfigCopyResult = z.infer<typeof configCopyResult>;

// The config library: files kept on the central and linked to instances. Each link says how the
// instance's copy compares: same, differs, missing, or unreachable (the error says why).
export const templateState = z.enum(['same', 'differs', 'missing', 'unreachable']);
export const configTemplate = z.object({
  id: z.number().int(),
  dir: z.enum(EDITABLE_DIRS),
  name: z.string(),
  content: z.string(),
  updatedAt: z.string(),
  hosts: z.array(z.object({ hostId: z.number().int(), state: templateState, error: z.string().nullable() })),
});
export type ConfigTemplate = z.infer<typeof configTemplate>;
// Made from an instance's file (its content, that instance linked); a .conf becomes a .local
export const templateCreateBody = z.object({
  from: z.object({ hostId: z.number().int().positive(), dir: z.enum(EDITABLE_DIRS), name: configFileName }),
});
export const templateUpdateBody = z.object({
  content: z.string().min(1).max(CONFIG_FILE_MAX),
  hostIds: z.array(z.number().int().positive()).max(200),
});
export const templateHostsBody = z.object({ hostIds: z.array(z.number().int().positive()).min(1).max(200) });
export const templatePullBody = z.object({ hostId: z.number().int().positive() });
export const templatePushResult = z.object({
  results: z.array(
    z.object({ hostId: z.number().int(), ok: z.boolean(), code: z.string().nullable(), error: z.string().nullable() }),
  ),
});
export type TemplatePushResult = z.infer<typeof templatePushResult>;
