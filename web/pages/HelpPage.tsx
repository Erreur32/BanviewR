import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { Badge, Tabs, TextField } from '../components/ui.tsx';
import { fillCommand, HELP_GROUPS, type HelpGroup } from '../helpCommands.ts';

const GROUPS = Object.keys(HELP_GROUPS) as HelpGroup[];

// Commands to copy and run on the machine itself: BanviewR never runs them
export function HelpPage() {
  const { t } = useTranslation();
  const [group, setGroup] = useState<HelpGroup>('fail2ban');
  const [jail, setJail] = useState('');
  const [ip, setIp] = useState('');
  return (
    <div className="page space-y-4">
      <h1 className="text-xl font-semibold">{t('nav.commands')}</h1>
      <p className="text-sm text-muted">{t('help.intro')}</p>
      <div className="flex flex-wrap gap-x-4">
        <TextField label={t('help.jail')} value={jail} placeholder="sshd" onChange={(e) => setJail(e.target.value)} />
        <TextField label={t('help.ip')} value={ip} placeholder="203.0.113.7" onChange={(e) => setIp(e.target.value)} />
      </div>
      <Tabs
        label={t('nav.commands')}
        tabs={GROUPS.map((id) => ({ id, label: t(`help.groups.${id}`) }))}
        value={group}
        onChange={setGroup}
      />
      <ul className="space-y-4">
        {HELP_GROUPS[group].map((command) => (
          <li key={command.id} className="space-y-1.5">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {t(`help.cmd.${command.id}`)}
              {'changes' in command && <Badge tone="warn">{t('help.changes')}</Badge>}
            </p>
            <CodeBlock label="shell" code={fillCommand(command.code, jail.trim(), ip.trim())} />
          </li>
        ))}
      </ul>
    </div>
  );
}
