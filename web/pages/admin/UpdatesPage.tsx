import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { UpdateStatus } from '../../../shared/updates.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { Badge, Button, Card, CheckboxField, PageTitle } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';
import { updatesQuery } from '../../updates.ts';

export function UpdatesPage() {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const status = useQuery(updatesQuery);
  const done = (result: { status: UpdateStatus }) => queryClient.setQueryData(updatesQuery.queryKey, result.status);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.put<{ status: UpdateStatus }>('/updates', { enabled }),
    onSuccess: (result) => {
      done(result);
      notify('success', t(result.status.enabled ? 'updates.on' : 'updates.off'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const check = useMutation({
    mutationFn: () => api.post<{ status: UpdateStatus }>('/updates/check'),
    onSuccess: done,
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const s = status.data;

  return (
    <div className="max-w-6xl space-y-4">
      <PageTitle icon="download">{t('updates.title')}</PageTitle>
      <QueryStatus query={status} />
      {s && (
        <Card title={t('updates.cardTitle')}>
          <p className="mb-3 text-sm">
            {t('updates.current', { version: s.current })}{' '}
            {s.newer && s.latest && <Badge tone="accent">{t('updates.available', { version: s.latest })}</Badge>}
            {s.enabled && !s.newer && s.latest && <Badge tone="ok">{t('updates.upToDate')}</Badge>}
          </p>
          <CheckboxField
            label={t('updates.enable')}
            checked={s.enabled}
            disabled={toggle.isPending}
            onChange={(e) => toggle.mutate(e.target.checked)}
          />
          <p className="mb-3 text-xs text-muted">{t('updates.privacy')}</p>
          {s.enabled && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Button variant="secondary" size="sm" disabled={check.isPending} onClick={() => check.mutate()}>
                {check.isPending ? t('updates.checking') : t('updates.checkNow')}
              </Button>
              {s.checkedAt && (
                <span className="text-xs text-muted">{t('updates.checkedAt', { date: formatDate(s.checkedAt) })}</span>
              )}
              {s.error && <span className="text-xs text-danger">{t('updates.failed', { error: s.error })}</span>}
              {s.url && (
                <a className="text-accent hover:underline" href={s.url} target="_blank" rel="noreferrer">
                  {t('updates.notes', { version: s.latest })}
                </a>
              )}
            </div>
          )}
          <p className="mt-4 text-xs text-muted">{t('updates.how')}</p>
        </Card>
      )}
    </div>
  );
}
