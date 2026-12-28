import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { type FirewallAlignment, type FirewallAudit, firewallRead, uncheckedJails } from '../../shared/firewall.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { HostSwitch } from '../components/HostSwitch.tsx';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Card, Intro, Notice, PageTitle, Table } from '../components/ui.tsx';
import { notify } from '../stores/notificationStore.ts';
import { IpLink } from './JailsPage.tsx';
import { MachineFirewall } from './MachineFirewall.tsx';

const BACKENDS = ['iptables', 'ipset', 'nftables'] as const;
const ALIGN_TONE = { critical: 'danger', warning: 'warn', info: 'neutral' } as const;
const STATE_TONE = { aligned: 'ok', issues: 'danger', unknown: 'neutral' } as const;

// The machine's firewall as a whole: one engine, one way to ban, its manager used, nothing left behind
function AlignmentCard({ alignment }: Readonly<{ alignment: FirewallAlignment }>) {
  const { t } = useTranslation();
  const facts = [
    alignment.managers.length > 0 && t('firewall.align.managers', { list: alignment.managers.join(', ') }),
    alignment.mechanisms.length > 0 && t('firewall.align.mechanisms', { list: alignment.mechanisms.join(', ') }),
    alignment.docker && t('firewall.align.docker'),
    alignment.legacy === null && t('firewall.align.legacyUnknown'),
  ].filter(Boolean);
  return (
    <Card title={t('firewall.align.title')}>
      <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={STATE_TONE[alignment.state]}>{t(`firewall.align.state.${alignment.state}`)}</Badge>
        {facts.length > 0 && <span className="text-muted">{facts.join(' · ')}</span>}
      </p>
      {alignment.issues.length > 0 && (
        <ul className="space-y-2">
          {alignment.issues.map((issue) => (
            <li key={issue.kind} className="text-sm">
              <Badge tone={ALIGN_TONE[issue.severity]}>{t(`firewall.align.severity.${issue.severity}`)}</Badge>{' '}
              {t(`firewall.align.kinds.${issue.kind}`, { targets: issue.targets.join(', ') })}
              <p className="mt-0.5 ml-1 text-xs text-muted">{t(`firewall.align.fix.${issue.kind}`)}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">{t('firewall.align.watch')}</p>
    </Card>
  );
}

function HostFirewall({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
  // Runs a dozen processes on the host: on demand, not on a timer
  const query = useQuery({
    queryKey: ['hosts', hostId, 'firewall'],
    queryFn: () => api.get<{ audit: FirewallAudit }>(`/hosts/${hostId}/firewall`),
    refetchOnWindowFocus: false,
  });
  const isAdmin = useCurrentUser().role === 'admin';
  const audit = query.data?.audit;
  const unreadable = audit && !firewallRead(audit);
  // Their tool could not be read: finding no issue says nothing about them
  const unchecked = audit ? uncheckedJails(audit) : [];
  const issuesOf = (jail: string) => audit?.issues.filter((i) => i.jail === jail).length ?? 0;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" disabled={query.isFetching} onClick={() => query.refetch()}>
          {query.isFetching ? t('firewall.running') : t('firewall.rerun')}
        </Button>
        {audit &&
          BACKENDS.map((b) => (
            <Badge key={b} tone={audit.readable[b] ? 'ok' : 'neutral'}>
              {t(audit.readable[b] ? 'firewall.read' : 'firewall.notRead', { backend: b })}
            </Badge>
          ))}
      </div>
      <QueryStatus query={query} />
      {unreadable && <Notice tone="danger">{t('firewall.unreadable')}</Notice>}

      {audit?.alignment && <AlignmentCard alignment={audit.alignment} />}
      {isAdmin && <MachineFirewall hostId={hostId} />}
      {audit && !unreadable && (
        <Card title={t('firewall.issuesTitle', { count: audit.issues.length })}>
          {unchecked.length > 0 && (
            <div className="mb-3">
              <Notice>{t('firewall.unchecked', { jails: unchecked.join(', ') })}</Notice>
            </div>
          )}
          {audit.issues.length === 0 ? (
            unchecked.length === 0 && <p className="text-sm text-ok">{t('firewall.noIssue')}</p>
          ) : (
            <Table columns={[t('firewall.severity'), t('firewall.issue'), t('jails.ip'), t('firewall.jail')]}>
              {audit.issues.map((issue, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the list is replaced as a whole on each run
                <tr key={i}>
                  <td>
                    <Badge tone={issue.severity === 'critical' ? 'danger' : 'neutral'}>
                      {t(`firewall.severities.${issue.severity}`)}
                    </Badge>
                  </td>
                  <td>
                    {t(`firewall.kinds.${issue.kind}`, { target: issue.target })}
                    {issue.fix && <FixCommand command={issue.fix} />}
                  </td>
                  <td className="font-mono text-xs">
                    {issue.ip?.includes('/') ? issue.ip : issue.ip && <IpLink hostId={hostId} ip={issue.ip} />}
                  </td>
                  <td className="text-muted">{issue.jail ?? '-'}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}

      {audit && (
        <Card title={t('firewall.jailsTitle')}>
          <Table columns={[t('firewall.jail'), t('firewall.action'), t('firewall.target'), t('jails.banned')]}>
            {audit.jails.flatMap(({ jail, banned, actions }) =>
              (actions.length ? actions : [null]).map((a, i) => (
                <tr key={`${jail}-${a?.action ?? ''}`}>
                  <td>
                    {i === 0 && (
                      <span className="flex items-center gap-2">
                        {jail}
                        {issuesOf(jail) > 0 && <Badge tone="danger">{issuesOf(jail)}</Badge>}
                      </span>
                    )}
                  </td>
                  <td>
                    {a ? (
                      <>
                        {a.action} <Badge>{t(`firewall.mechanisms.${a.kind}`)}</Badge>
                      </>
                    ) : (
                      <span className="text-muted">{t('firewall.noAction')}</span>
                    )}
                  </td>
                  <td className="font-mono text-xs">
                    {a?.target ?? <span className="font-sans text-muted">{t('firewall.notChecked')}</span>}
                  </td>
                  {/* Addresses held now stand out in red, an empty jail stays grey */}
                  <td className={banned > 0 ? 'font-semibold text-danger' : 'text-muted'}>{i === 0 ? banned : ''}</td>
                </tr>
              )),
            )}
          </Table>
        </Card>
      )}
    </>
  );
}

// The command that sets an issue right, run by hand on the machine: BanviewR never runs it
function FixCommand({ command }: Readonly<{ command: string }>) {
  const { t } = useTranslation();
  const copy = async () => {
    await navigator.clipboard.writeText(command);
    notify('success', t('firewall.fixCopied'));
  };
  return (
    <div className="mt-1 flex items-start gap-2">
      <code className="min-w-0 flex-1 rounded bg-bg2 px-2 py-1 font-mono text-xs break-all">{command}</code>
      <Button variant="secondary" size="sm" onClick={copy}>
        {t('firewall.copyFix')}
      </Button>
    </div>
  );
}

export function FirewallPage() {
  const { t } = useTranslation();
  return (
    <div className="page space-y-4">
      <PageTitle icon="firewall">{t('firewall.title')}</PageTitle>
      <Intro lead>{t('firewall.intro')}</Intro>
      <HostSwitch>{(hostId) => <HostFirewall key={hostId} hostId={hostId} />}</HostSwitch>
    </div>
  );
}
