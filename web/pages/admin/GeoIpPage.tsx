import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GeoDbStatus } from '../../../shared/geoip.ts';
import { api } from '../../api.ts';
import { useFormatDateTime } from '../../auth.ts';
import { QueryStatus } from '../../components/QueryStatus.tsx';
import { Badge, Button, Card, CheckboxField, ConfirmButton, Table } from '../../components/ui.tsx';
import { errorText } from '../../errors.ts';
import { notify } from '../../stores/notificationStore.ts';

const geoipKey = ['geoip'];
type GeoIpStatus = { databases: GeoDbStatus[]; autoUpdate: boolean };

// A file there but not readable, the optional city file not downloaded, or a base one missing
function missingKey(db: GeoDbStatus) {
  if (db.error) return 'geoip.unreadable';
  return db.kind === 'city' ? 'geoip.optional' : 'geoip.missing';
}

export function GeoIpPage() {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const queryClient = useQueryClient();
  const status = useQuery({
    queryKey: geoipKey,
    queryFn: () => api.get<GeoIpStatus>('/geoip'),
  });
  const download = useMutation({
    mutationFn: () => api.post<GeoIpStatus>('/geoip/download'),
    onSuccess: (result) => {
      queryClient.setQueryData(geoipKey, result);
      // Bans and stats now carry countries
      queryClient.invalidateQueries({ queryKey: ['hosts'] });
      notify('success', t(installed ? 'geoip.updated' : 'geoip.downloaded'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const city = useMutation({
    mutationFn: (on: boolean) => (on ? api.post<GeoIpStatus>('/geoip/city') : api.delete<GeoIpStatus>('/geoip/city')),
    onSuccess: (result, on) => {
      queryClient.setQueryData(geoipKey, result);
      // Stats now carry places, or no longer do
      queryClient.invalidateQueries({ queryKey: ['hosts'] });
      notify('success', t(on ? 'geoip.city.downloaded' : 'geoip.city.off'));
    },
    onError: (err: Error) => notify('error', errorText(t, err)),
  });
  const auto = useMutation({
    mutationFn: (enabled: boolean) => api.put<GeoIpStatus>('/geoip/auto-update', { enabled }),
    // The box follows the click at once, and comes back if the server refuses
    onMutate: (enabled: boolean) => {
      const before = queryClient.getQueryData<GeoIpStatus>(geoipKey);
      if (before) queryClient.setQueryData(geoipKey, { ...before, autoUpdate: enabled });
      return { before };
    },
    onSuccess: (result) => {
      queryClient.setQueryData(geoipKey, result);
      notify('success', t(result.autoUpdate ? 'geoip.autoOn' : 'geoip.autoOff'));
    },
    onError: (err: Error, _enabled, context) => {
      if (context?.before) queryClient.setQueryData(geoipKey, context.before);
      notify('error', errorText(t, err));
    },
  });
  // Something to update: the button says so
  const installed = status.data?.databases.some((db) => db.loaded && db.kind !== 'city') ?? false;
  const cityLoaded = status.data?.databases.some((db) => db.kind === 'city' && db.loaded) ?? false;
  let cityButtonKey = cityLoaded ? 'geoip.update' : 'geoip.city.download';
  if (city.isPending) cityButtonKey = 'geoip.downloading';

  return (
    <div className="max-w-3xl space-y-4">
      <h1 className="text-xl font-semibold">{t('geoip.title')}</h1>
      <p className="text-sm text-muted">{t('geoip.intro')}</p>
      <QueryStatus query={status} />
      {status.data && (
        <Table columns={[t('geoip.database'), t('geoip.state'), t('geoip.type'), t('geoip.builtAt')]}>
          {status.data.databases.map((db) => (
            <tr key={db.kind}>
              <td>{t(`geoip.kind.${db.kind}`)}</td>
              <td>
                {db.loaded ? (
                  <Badge tone="ok">{t('geoip.loaded')}</Badge>
                ) : (
                  <Badge tone={db.error ? 'danger' : 'neutral'}>{t(missingKey(db))}</Badge>
                )}
              </td>
              <td className="font-mono text-xs text-muted">{db.type ?? db.error}</td>
              <td className="whitespace-nowrap text-muted">{formatDate(db.builtAt)}</td>
            </tr>
          ))}
        </Table>
      )}
      <Card title={t('geoip.downloadTitle')}>
        <p className="mb-2 text-sm text-muted">{t('geoip.downloadInfo')}</p>
        <p className="mb-4 text-sm text-muted">
          {t('geoip.license')}{' '}
          <a className="text-accent hover:underline" href="https://db-ip.com" target="_blank" rel="noreferrer">
            IP Geolocation by DB-IP
          </a>
        </p>
        <Button onClick={() => download.mutate()} disabled={download.isPending}>
          {download.isPending ? t('geoip.downloading') : t(installed ? 'geoip.update' : 'geoip.download')}
        </Button>
        {status.data && (
          <div className="mt-4">
            <CheckboxField
              label={t('geoip.autoLabel')}
              checked={status.data.autoUpdate}
              disabled={auto.isPending}
              onChange={(e) => auto.mutate(e.target.checked)}
            />
            <p className="text-xs text-muted">{t('geoip.autoHint')}</p>
          </div>
        )}
      </Card>
      <Card title={t('geoip.city.title')}>
        <p className="mb-4 text-sm text-muted">{t('geoip.city.info')}</p>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => city.mutate(true)} disabled={city.isPending}>
            {t(cityButtonKey)}
          </Button>
          {cityLoaded && (
            <ConfirmButton
              size="md"
              confirmLabel={t('common.confirm')}
              onConfirm={() => city.mutate(false)}
              disabled={city.isPending}
            >
              {t('geoip.city.remove')}
            </ConfirmButton>
          )}
        </div>
        {cityLoaded && status.data && (
          <p className={`mt-3 text-xs ${status.data.autoUpdate ? 'text-ok' : 'text-muted'}`}>
            {t(status.data.autoUpdate ? 'geoip.city.autoOn' : 'geoip.city.autoOff')}
          </p>
        )}
      </Card>
      <Card title={t('geoip.manualTitle')}>
        <p className="text-sm text-muted">{t('geoip.manualInfo')}</p>
      </Card>
    </div>
  );
}
