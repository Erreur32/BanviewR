import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { DomainStats } from '../../shared/fail2ban.ts';
import { api } from '../api.ts';
import { useCurrentUser } from '../auth.ts';
import { errorText } from '../errors.ts';
import { faviconsQuery } from '../favicons.ts';
import { hostBase } from '../hosts.ts';
import { notify } from '../stores/notificationStore.ts';
import { JailsByHost } from './HostTag.tsx';
import { SiteIcon } from './SiteIcon.tsx';
import { Card, CheckboxField, Table } from './ui.tsx';

// Admins only: the server then fetches each site's icon from the site itself (off by default)
function FaviconSwitch() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const enabled = useQuery(faviconsQuery).data;
  const toggle = useMutation({
    mutationFn: (on: boolean) => api.put<{ enabled: boolean }>('/favicons', { enabled: on }),
    onSuccess: (r) => {
      queryClient.setQueryData(faviconsQuery.queryKey, r.enabled);
      notify('success', t(r.enabled ? 'domains.iconsOn' : 'domains.iconsOff'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  if (enabled === undefined) return null;
  return (
    <div className="mt-3">
      <CheckboxField
        label={t('domains.icons')}
        checked={enabled}
        disabled={toggle.isPending}
        onChange={(e) => toggle.mutate(e.target.checked)}
      />
      <p className="mt-1 text-xs text-muted">{t('domains.iconsPrivacy')}</p>
    </div>
  );
}

// The sites the bans were about, read locally from the log lines fail2ban keeps with each ban
export function AttackedDomains({ hostId, days }: Readonly<{ hostId: number; days: number }>) {
  const { t } = useTranslation();
  const isAdmin = useCurrentUser().role === 'admin';
  const query = useQuery({
    queryKey: ['hosts', hostId, 'domains', days],
    queryFn: () => api.get<{ stats: DomainStats }>(`${hostBase(hostId)}/domains?days=${days}`),
    refetchInterval: 60_000,
  });
  const data = query.data?.stats;
  if (!data) return null;
  const max = Math.max(1, ...data.domains.map((d) => d.bans));
  return (
    <Card title={t('domains.title')}>
      <p className="mb-3 text-xs text-muted">{t('domains.hint')}</p>
      {data.domains.length === 0 ? (
        <p className="text-sm text-muted">{t('domains.none')}</p>
      ) : (
        <Table
          columns={[t('domains.domain'), t('domains.bans'), t('domains.ips'), t('domains.jails'), t('domains.paths')]}
        >
          {data.domains.map((d) => (
            <tr key={d.domain}>
              <td className="relative min-w-48">
                <span
                  aria-hidden="true"
                  className="absolute inset-y-1 left-0 rounded bg-danger/15"
                  style={{ width: `${(d.bans / max) * 100}%` }}
                />
                <span className="relative inline-flex items-center gap-2 font-mono text-xs font-semibold">
                  <SiteIcon domain={d.domain} />
                  {d.domain}
                </span>
              </td>
              <td className="font-mono text-xs">{d.bans}</td>
              <td className="font-mono text-xs text-muted">{d.ips}</td>
              <td className="text-xs">
                <JailsByHost names={d.jails} />
              </td>
              <td className="!w-[45%] min-w-80 max-w-0 text-xs text-muted">
                {d.paths.map((p) => (
                  <span key={p.path} className="block truncate font-mono" title={p.path}>
                    {p.path} <span className="text-[10px]">×{p.bans}</span>
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {isAdmin && <FaviconSwitch />}
    </Card>
  );
}
