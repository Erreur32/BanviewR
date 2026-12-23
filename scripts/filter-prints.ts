// Rebuilds server/filterPrints.json from fail2ban's own releases, after a new one. All of them are
// needed, one folder each (0.10.2, 0.10.6, 0.11.1, 0.11.2, 1.0.1, 1.0.2, 1.1.0, 1.1.1):
//   git clone --depth 1 --branch 1.1.0 https://github.com/fail2ban/fail2ban node_modules/.cache/fail2ban/1.1.0
//   npx tsx scripts/filter-prints.ts
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { settingPrints, toText } from '../server/filterOrigin.ts';

const folder = resolve(import.meta.dirname, '../node_modules/.cache/fail2ban');
const versions = readdirSync(folder).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const prints: Record<string, { version: string; settings: string }[]> = {};
for (const version of versions) {
  const filters = join(folder, version, 'config', 'filter.d');
  for (const file of readdirSync(filters).filter((f) => f.endsWith('.conf'))) {
    const name = file.slice(0, -'.conf'.length);
    const settings = toText(settingPrints(readFileSync(join(filters, file), 'utf8')));
    prints[name] ??= [];
    const last = prints[name].at(-1);
    // Unchanged since the release before: said by its latest version
    if (last?.settings === settings) last.version = version;
    else prints[name].push({ version, settings });
  }
}
const sorted = Object.fromEntries(Object.entries(prints).sort(([a], [b]) => a.localeCompare(b, 'en')));
writeFileSync(resolve(import.meta.dirname, '../server/filterPrints.json'), `${JSON.stringify(sorted, null, 2)}\n`);
