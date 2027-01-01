import { useQueries, useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { type FirewallAlignment, type FirewallAudit, firewallRead, uncheckedJails } from '../../shared/firewall.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { HostPage } from '../components/HostSwitch.tsx';
import { HostTag } from '../components/HostTag.tsx';
import { MachinesNotice, MachinesStatus, together } from '../components/Machines.tsx';
import { Badge, Button, Card, Table } from '../components/ui.tsx';
import { ALL_HOSTS, hostsQuery } from '../hosts.ts';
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

type HostAudit = { hostId: number; audit: FirewallAudit };
const wasRead = ({ audit }: HostAudit) => firewallRead(audit);
// What to fix in the machine's alignment: a tip is not a problem, it stays on the machine's own tab
const toAlign = (audit: FirewallAudit) => audit.alignment?.issues.filter((i) => i.severity !== 'info') ?? [];

// Every machine's verdict, side by side
function MachinesCard({ audits }: Readonly<{ audits: HostAudit[] }>) {
  const { t } = useTranslation();
  const banned = (audit: FirewallAudit) => audit.jails.reduce((total, j) => total + j.banned, 0);
  return (
    <Card title={t('firewall.align.title')}>
      <Table columns={[t('nav.instance'), t('firewall.state'), t('firewall.issue'), t('jails.banned'), '']}>
        {audits.map(({ hostId, audit }) => {
          const state = audit.alignment?.state ?? 'unknown';
          const problems = audit.issues.length + toAlign(audit).length;
          return (
            <tr key={hostId}>
              <td>
                <HostTag hostId={hostId} />
              </td>
              <td>
                <Badge tone={STATE_TONE[state]}>{t(`firewall.align.state.${state}`)}</Badge>
              </td>
              <td className={problems > 0 ? 'font-semibold text-danger' : 'text-muted'}>{problems}</td>
              <td className="text-muted">{banned(audit)}</td>
              <td>
                <Backends audit={audit} />
              </td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}

// Which tools could be read
function Backends({ audit }: Readonly<{ audit: FirewallAudit }>) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      {BACKENDS.map((b) => (
        <Badge key={b} tone={audit.readable[b] ? 'ok' : 'neutral'}>
          {t(audit.readable[b] ? 'firewall.read' : 'firewall.notRead', { backend: b })}
        </Badge>
      ))}
    </span>
  );
}

function IssuesCard({ audits, several }: Readonly<{ audits: HostAudit[]; several: boolean }>) {
  const { t } = useTranslation();
  const issues = audits.flatMap(({ hostId, audit }) => audit.issues.map((issue) => ({ hostId, issue })));
  if (issues.length === 0) return null;
  const machine = several ? [t('nav.instance')] : [];
  return (
    <Card title={t('firewall.issuesTitle', { count: issues.length })}>
      <Table columns={[...machine, t('firewall.severity'), t('firewall.issue'), t('jails.ip'), t('firewall.jail')]}>
        {issues.map(({ hostId, issue }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is replaced as a whole on each run
          <tr key={i}>
            {several && (
              <td>
                <HostTag hostId={hostId} />
              </td>
            )}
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
    </Card>
  );
}

// One row per action of a jail; its name and its bans on the first
function JailTargets({ hostId, audit, several }: Readonly<HostAudit & { several: boolean }>) {
  const { t } = useTranslation();
  const issuesOf = (jail: string) => audit.issues.filter((i) => i.jail === jail).length;
  return audit.jails.flatMap(({ jail, banned, actions }) =>
    (actions.length ? actions : [null]).map((a, i) => (
      <tr key={`${jail}-${a?.action ?? ''}`}>
        {several && <td>{i === 0 && <HostTag hostId={hostId} />}</td>}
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
  );
}

// The audit of one machine, or of all of them: their verdicts first, then the details of those with a problem
function Firewalls({ hostIds }: Readonly<{ hostIds: number[] }>) {
  const { t } = useTranslation();
  const several = hostIds.length > 1;
  // Runs a dozen processes on each host: on demand, not on a timer
  const queries = useQueries({
    queries: hostIds.map((hostId) => ({
      queryKey: ['hosts', hostId, 'firewall'],
      queryFn: () => api.get<{ audit: FirewallAudit }>(`/hosts/${hostId}/firewall`),
      refetchOnWindowFocus: false,
    })),
  });
  const isAdmin = useCurrentUser().role === 'admin';
  const rerun = together(queries);
  const audits: HostAudit[] = hostIds.flatMap((hostId, i) => {
    const audit = queries[i]?.data?.audit;
    return audit ? [{ hostId, audit }] : [];
  });
  const read = audits.filter(wasRead);
  const [only] = several ? [] : audits;
  const misaligned = several ? audits.filter(({ audit }) => toAlign(audit).length > 0) : audits;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" size="sm" disabled={rerun.isFetching} onClick={rerun.refetch}>
          {rerun.isFetching ? t('firewall.running') : t('firewall.rerun')}
        </Button>
        {only && <Backends audit={only.audit} />}
      </div>
      <MachinesStatus hostIds={hostIds} queries={queries} />
      <MachinesNotice hostIds={audits.filter((a) => !wasRead(a)).map((a) => a.hostId)} several={several} tone="danger">
        {t('firewall.unreadable')}
      </MachinesNotice>

      {several && audits.length > 0 && <MachinesCard audits={audits} />}
      {misaligned.map(({ hostId, audit }) => (
        <Fragment key={hostId}>
          {several && <HostTag hostId={hostId} />}
          {audit.alignment && <AlignmentCard alignment={audit.alignment} />}
          {several && isAdmin && <MachineFirewall hostId={hostId} />}
        </Fragment>
      ))}
      {!several && isAdmin && hostIds.map((id) => <MachineFirewall key={id} hostId={id} />)}
      {/* Their tool could not be read: finding no issue says nothing about them */}
      {read.map(({ hostId, audit }) => {
        const jails = uncheckedJails(audit);
        return (
          jails.length > 0 && (
            <MachinesNotice key={hostId} hostIds={[hostId]} several={several}>
              {t('firewall.unchecked', { jails: jails.join(', ') })}
            </MachinesNotice>
          )
        );
      })}
      <IssuesCard audits={read} several={several} />
      {audits.length > 0 && (
        <Card title={t('firewall.jailsTitle')}>
          <Table
            columns={[
              ...(several ? [t('nav.instance')] : []),
              t('firewall.jail'),
              t('firewall.action'),
              t('firewall.target'),
              t('jails.banned'),
            ]}
          >
            {audits.map((a) => (
              <JailTargets key={a.hostId} {...a} several={several} />
            ))}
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
  const hosts = useQuery(hostsQuery).data?.hosts ?? [];
  return (
    <HostPage icon="firewall" title={t('firewall.title')} intro={t('firewall.intro')} global>
      {(hostId) => <Firewalls key={hostId} hostIds={hostId === ALL_HOSTS ? hosts.map((h) => h.id) : [hostId]} />}
    </HostPage>
  );
}
