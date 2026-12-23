import type { StaleConfig } from '../shared/jailChecks.ts';

const CONF = '/etc/fail2ban';
// The names come from the machine and end up in a root shell: plain ones only
const PLAIN = /^[\w./-]+$/;

// The commands to take the package's filter, one line each; null when a name is not a plain one
export function staleCommands({ file, packaged }: Pick<StaleConfig, 'file' | 'packaged'>) {
  if (![file, packaged].every((name) => PLAIN.test(name) && !name.includes('..'))) return null;
  const kept = `${CONF}/${file}`;
  return {
    compare: `diff -u ${kept} ${CONF}/${packaged}`,
    // -b keeps the old one, with a ~ after its name: fail2ban does not read it
    replace: `sudo mv -b ${CONF}/${packaged} ${kept}`,
    reload: 'sudo fail2ban-client -t && sudo fail2ban-client reload',
    undo: `sudo mv ${kept}~ ${kept}`,
  };
}
