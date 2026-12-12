import { existsSync } from 'node:fs';

// The last journal entries a jail's journalmatch selects, as the syslog lines fail2ban-regex reads,
// read through python3-systemd: fail2ban's own systemd backend needs it, so it is there wherever a
// jail reads the journal (the Docker image included, which has no journalctl).
// Arguments: journal folder ('' for this machine's own), how many entries, then the match terms.
export const JOURNAL_READER = `
import sys
from systemd import journal
path, count, terms = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
reader = journal.Reader(path=path) if path else journal.Reader()
for term in terms:
    if term == '+':
        reader.add_disjunction()
    else:
        reader.add_match(term)
reader.seek_tail()
lines = []
while len(lines) < count:
    entry = reader.get_previous()
    if not entry:
        break
    message = entry.get('MESSAGE', '')
    if isinstance(message, bytes):
        message = message.decode('utf-8', 'replace')
    if isinstance(message, list):
        message = ' '.join(str(m) for m in message)
    name = entry.get('SYSLOG_IDENTIFIER') or entry.get('_COMM') or '?'
    pid = entry.get('SYSLOG_PID') or entry.get('_PID')
    when = entry['__REALTIME_TIMESTAMP'].strftime('%b %d %H:%M:%S')
    host = entry.get('_HOSTNAME', 'localhost')
    lines.append(f"{when} {host} {name}{f'[{pid}]' if pid else ''}: {message}".replace('\\n', ' '))
sys.stdout.write(''.join(f'{line}\\n' for line in reversed(lines)))
`;

// In a container, the machine's journal comes with its /var/log mount (persistent journal only)
export function journalFolder(): string | null {
  if (!existsSync('/.dockerenv')) return '';
  return existsSync('/var/log/journal') ? '/var/log/journal' : null;
}
