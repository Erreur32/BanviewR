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
