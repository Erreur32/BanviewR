import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { DiagnosticCheck, DiagnosticResult } from '../../shared/diagnostics.ts';
import { api } from '../api.ts';
import { QueryStatus } from '../components/QueryStatus.tsx';
import { Badge, Button, Modal } from '../components/ui.tsx';
import { JailChecksSection } from './JailChecks.tsx';

const TONES = { ok: 'ok', info: 'neutral', warn: 'warn', fail: 'danger' } as const;

// The fix for a check, where there is one: a compose line, a fail2ban setting
function Fix({ check, agent }: Readonly<{ check: DiagnosticCheck; agent: boolean }>) {
  const { t, i18n } = useTranslation();
  const key = `diagnostics.fix.${check.id}.${check.variant}`;
  if (check.status === 'ok' || !i18n.exists(key)) return null;
  const where = t(agent ? 'diagnostics.whereAgent' : 'diagnostics.whereLocal');
  return (
    <pre className="mt-1 overflow-x-auto rounded bg-bg2 px-2 py-1 font-mono text-xs whitespace-pre-wrap">
      {t(key, { ...check.params, where })}
    </pre>
  );
}

// Whether fail2ban and its files are within BanviewR's reach, and the settings worth a look
export function DiagnosticsModal({
  hostId,
  name,
  jailsFirst = false,
  onClose,
}: Readonly<{ hostId: number; name: string; jailsFirst?: boolean; onClose: () => void }>) {
  const { t } = useTranslation();
  const result = useQuery({
    queryKey: ['hosts', hostId, 'diagnostics'],
    queryFn: () => api.get<{ diagnostics: DiagnosticResult }>(`/hosts/${hostId}/diagnostics`),
    staleTime: 0,
  });
  const data = result.data?.diagnostics;

  return (
    <Modal open title={t('diagnostics.title', { name })} onClose={onClose} size="lg">
      <div className="space-y-3">
        {jailsFirst && <JailChecksSection hostId={hostId} />}
        <QueryStatus query={result} label={t('diagnostics.running')} />
        {data && (
          <ul className="space-y-3">
            {data.checks.map((check) => (
              <li key={check.id} className="border-b border-border pb-2 last:border-0">
                <p className="text-sm">
                  <Badge tone={TONES[check.status]}>{t(`diagnostics.status.${check.status}`)}</Badge>{' '}
                  <span className="font-medium">{t(`diagnostics.names.${check.id}`)}</span>
                </p>
                <p className="mt-1 text-sm text-muted">
                  {t(`diagnostics.checks.${check.id}.${check.variant}`, check.params)}
                </p>
                <Fix check={check} agent={data.agent} />
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => result.refetch()} disabled={result.isFetching}>
            {t('diagnostics.again')}
          </Button>
        </div>
        {!jailsFirst && <JailChecksSection hostId={hostId} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
