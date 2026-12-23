import { createHash } from 'node:crypto';
import type { FilterOrigin } from '../shared/jailChecks.ts';
import prints from './filterPrints.json' with { type: 'json' };

// Whether a filter kept through an upgrade is only fail2ban's own older one, or holds changes made
// here: its settings compared with the prints of those fail2ban released (scripts/filter-prints.ts).
// Compared where fail2ban runs: the names of the settings changed go out, never their content.

type Settings = Map<string, string>;
// "sshd": the releases that changed it, each as "section.setting:hash ..."
type Prints = Record<string, { version: string; settings: string }[]>;

const print = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 10);

// "section.setting" -> print of its value; comments, blank lines and indentation do not count
export function settingPrints(content: string): Settings {
  const values = new Map<string, string[]>();
  let section = '';
  let value: string[] | undefined;
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const indented = raw.startsWith(' ') || raw.startsWith('\t');
    const equals = line.indexOf('=');
    if (indented) value?.push(line);
    else if (line.startsWith('[') && line.endsWith(']')) {
      section = line.slice(1, -1);
      value = undefined;
    } else if (equals > 0) {
      value = [line.slice(equals + 1).trim()].filter(Boolean);
      values.set(`${section}.${line.slice(0, equals).trim()}`, value);
    }
  }
  return new Map([...values].map(([name, lines]) => [name, print(lines.join('\n'))]));
}

export const toText = (settings: Settings) => [...settings].map(([name, hash]) => `${name}:${hash}`).join(' ');
function fromText(text: string): Settings {
  return new Map(
    text.split(' ').map((entry) => {
      const colon = entry.lastIndexOf(':');
      return [entry.slice(0, colon), entry.slice(colon + 1)] as const;
    }),
  );
}

// Settings of the kept file that neither this release nor the new file explains, removed ones included
const changed = (kept: Settings, base: Settings, packaged: Settings) =>
  [...new Set([...kept.keys(), ...base.keys()])].filter(
    (name) => kept.get(name) !== base.get(name) && kept.get(name) !== packaged.get(name),
  );

export function filterOrigin(
  name: string,
  keptText: string,
  packagedText: string,
  known: Prints = prints,
): FilterOrigin {
  const kept = settingPrints(keptText);
  const packaged = settingPrints(packagedText);
  // The same settings as the new file: only comments differ
  if (changed(kept, packaged, packaged).length === 0) return { state: 'stock', version: null, own: [] };
  let best: { version: string; own: string[]; of: number } | undefined;
  for (const { version, settings } of Object.hasOwn(known, name) ? (known[name] ?? []) : []) {
    const base = fromText(settings);
    const own = changed(kept, base, packaged);
    // The latest release wins a tie: they come oldest first
    if (!best || own.length <= best.own.length) best = { version, own, of: base.size };
  }
  // Mostly different: another filter of that name, nothing to conclude
  if (!best || best.own.length * 2 > best.of) return { state: 'unknown', version: null, own: [] };
  const own = [...new Set(best.own.map((s) => s.slice(s.indexOf('.') + 1)))];
  return {
    state: own.length > 0 ? 'own' : 'stock',
    version: best.version,
    own: own.map((s) => s.slice(0, 64)).slice(0, 20),
  };
}
