// Commands worth knowing on a machine, by subject. Explained by the keys help.cmd.<id>.
// changes: does something, the others only read.
type HelpCommand = { id: string; code: string; changes?: true };

export const HELP_GROUPS = {
  fail2ban: [
    { id: 'service', code: 'systemctl status fail2ban' },
    { id: 'jails', code: 'sudo fail2ban-client status' },
    { id: 'jail', code: 'sudo fail2ban-client status <jail>' },
    { id: 'banned', code: 'sudo fail2ban-client banned' },
    { id: 'bannedIp', code: 'sudo fail2ban-client banned <ip>' },
    { id: 'ignore', code: 'sudo fail2ban-client get <jail> ignoreip' },
    { id: 'unban', code: 'sudo fail2ban-client set <jail> unbanip <ip>', changes: true },
    { id: 'unbanAll', code: 'sudo fail2ban-client unban <ip>', changes: true },
    { id: 'ban', code: 'sudo fail2ban-client set <jail> banip <ip>', changes: true },
  ],
  config: [
    { id: 'test', code: 'sudo fail2ban-client -t' },
    { id: 'regex', code: 'sudo fail2ban-regex /var/log/auth.log /etc/fail2ban/filter.d/sshd.conf' },
    { id: 'regexJournal', code: 'sudo fail2ban-regex systemd-journal /etc/fail2ban/filter.d/sshd.conf' },
    { id: 'locals', code: 'ls -l /etc/fail2ban/*.local /etc/fail2ban/jail.d/' },
    { id: 'reload', code: 'sudo fail2ban-client reload', changes: true },
    { id: 'reloadJail', code: 'sudo fail2ban-client reload <jail>', changes: true },
  ],
  logs: [
    { id: 'follow', code: 'sudo tail -f /var/log/fail2ban.log' },
    { id: 'grepIp', code: "sudo zgrep -hF '<ip>' /var/log/fail2ban.log*" },
    {
      id: 'top',
      code: "sudo zgrep -h ' Ban ' /var/log/fail2ban.log* | awk '{print $NF}' | sort | uniq -c | sort -rn | head -20",
    },
    { id: 'journal', code: 'sudo journalctl -u fail2ban -n 100 --no-pager' },
    { id: 'ssh', code: "sudo journalctl -t sshd -t sshd-session --since today --no-pager | grep -i 'failed'" },
  ],
  firewall: [
    { id: 'nft', code: 'sudo nft list ruleset | grep -i f2b' },
    { id: 'iptables', code: 'sudo iptables -S | grep -i f2b' },
    { id: 'ip6tables', code: 'sudo ip6tables -S | grep -i f2b' },
    { id: 'input', code: 'sudo iptables -L INPUT -n -v --line-numbers' },
    { id: 'docker', code: 'sudo iptables -L DOCKER-USER -n -v --line-numbers' },
    { id: 'ipsets', code: 'sudo ipset list -t' },
    { id: 'ipsetTest', code: 'sudo ipset test f2b-<jail> <ip>' },
    { id: 'ufw', code: 'sudo ufw status verbose' },
    { id: 'firewalld', code: 'sudo firewall-cmd --list-all' },
  ],
  machine: [
    { id: 'ports', code: 'sudo ss -tulpn' },
    { id: 'logins', code: 'last -n 20' },
    { id: 'failedLogins', code: 'sudo lastb -n 20' },
    { id: 'disk', code: 'df -h' },
  ],
  banviewr: [
    { id: 'container', code: 'docker ps --filter name=banviewr' },
    { id: 'containerLogs', code: 'docker logs --since 1h banviewr' },
    { id: 'agent', code: 'systemctl status banviewr-agent' },
    { id: 'agentLogs', code: 'sudo journalctl -u banviewr-agent -n 50 --no-pager' },
  ],
} as const satisfies Record<string, HelpCommand[]>;
export type HelpGroup = keyof typeof HELP_GROUPS;

const JAIL = /^\w[\w.-]{0,63}$/;
const ADDRESS = /^[\da-f][\da-f.:]{1,44}$/i;

// The reader's jail and address put in the command. It is pasted in a root shell: anything that does
// not look like one leaves the placeholder.
export function fillCommand(code: string, jail: string, ip: string) {
  return code
    .replaceAll('<jail>', JAIL.test(jail) ? jail : '<jail>')
    .replaceAll('<ip>', ADDRESS.test(ip) ? ip : '<ip>');
}
