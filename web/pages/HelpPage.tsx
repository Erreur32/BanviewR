import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CodeBlock } from '../components/CodeBlock.tsx';
import { BarInput } from '../components/fields.tsx';
import { Badge, Page, TabPanel } from '../components/ui.tsx';
import { fillCommand, HELP_GROUPS } from '../helpCommands.ts';
import { HELP_TABS } from '../linkSearch.ts';
import { useTab } from '../tabs.ts';

// Commands to copy and run on the machine itself: BanviewR never runs them
export function HelpPage() {
  const { t } = useTranslation();
  const [group, setGroup] = useTab('/help', HELP_TABS, 'fail2ban');
  const [jail, setJail] = useState('');
  const [ip, setIp] = useState('');
  return (
    <Page icon="help" title={t('nav.commands')} intro={t('help.intro')}>
      <TabPanel
        label={t('nav.commands')}
        tabs={HELP_TABS.map((id) => ({ id, label: t(`help.groups.${id}`) }))}
        value={group}
        onChange={setGroup}
        tools={
          <>
            <BarInput type="text" label={`${t('help.jail')} (sshd)`} value={jail} onChange={setJail} />
            <BarInput type="text" label={`${t('help.ip')} (203.0.113.7)`} value={ip} onChange={setIp} />
          </>
        }
      >
        <ul className="space-y-4 p-5">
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
      </TabPanel>
    </Page>
  );
}
