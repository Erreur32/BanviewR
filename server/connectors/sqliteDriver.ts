// How fail2ban's database is opened. The central reads it with better-sqlite3, which it already
// carries for its own database (registered in db/index.ts). The agent uses the SQLite built into
// Node: a native module cannot go into its single binary.
export type SqliteStatement = {
  all(...params: (string | number)[]): unknown[];
  get(...params: (string | number)[]): unknown;
};
export type SqliteDb = { prepare(sql: string): SqliteStatement; close(): void };
// Read-only, and a missing file is an error: never creates anything
export type OpenReadOnly = (path: string) => SqliteDb;

let driver: OpenReadOnly | null = null;

export function setSqliteDriver(open: OpenReadOnly) {
  driver = open;
}

export function openReadOnly(path: string) {
  if (!driver) throw new Error('No SQLite driver registered');
  return driver(path);
}

// Loaded at the first read, through getBuiltinModule so that no bundler tries to resolve it
export const nodeSqlite: OpenReadOnly = (path) => {
  const { DatabaseSync } = withoutSqliteWarning(
    () => process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite'),
  );
  return new DatabaseSync(path, { readOnly: true });
};

// Node 22 prints "SQLite is an experimental feature" once at load: noise in the agent's JSON log
function withoutSqliteWarning<T>(load: () => T) {
  const emit = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (String(warning).includes('SQLite')) return;
    (emit as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return load();
  } finally {
    process.emitWarning = emit;
  }
}
