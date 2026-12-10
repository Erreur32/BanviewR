import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { IpLocal, IpWhois } from '../../shared/ipInfo.ts';
import { api } from '../api.ts';
import { useFormatDateTime } from '../auth.ts';
import { errorText } from '../errors.ts';
import { flagUrl, SafeBadge, useCountryName } from './IpOrigin.tsx';
import { Badge, Button, Card, ErrorText } from './ui.tsx';

function BigFlag({ code }: Readonly<{ code: string }>) {
  const url = flagUrl(code);
  if (!url) return <span className="font-mono text-lg text-muted">{code}</span>;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      width={40}
      height={30}
      className="h-[30px] w-10 rounded ring-1 ring-black/20"
    />
  );
}

function Row({ label, children }: Readonly<{ label: string; children: React.ReactNode }>) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 py-1 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

// The registry's record, on click: the address leaves BanviewR only then
function WhoisDetails({ whois }: Readonly<{ whois: IpWhois }>) {
  const { t } = useTranslation();
  const formatDate = useFormatDateTime();
  const countryName = useCountryName();
  return (
    <dl className="mt-3 divide-y divide-border border-border border-t">
      {whois.name && (
        <Row label={t('ipInfo.netName')}>
          <span className="font-mono">{whois.name}</span>
          {whois.type && <span className="ml-2 text-xs text-muted">{whois.type}</span>}
        </Row>
      )}
      {whois.holder && <Row label={t('ipInfo.holder')}>{whois.holder}</Row>}
      {(whois.cidrs.length > 0 || whois.range) && (
        <Row label={t('ipInfo.range')}>
          <span className="font-mono text-xs">{whois.cidrs.length > 0 ? whois.cidrs.join(', ') : whois.range}</span>
        </Row>
      )}
      {whois.country && <Row label={t('ipInfo.country')}>{countryName(whois.country)}</Row>}
      {whois.abuse.length > 0 && (
        <Row label={t('ipInfo.abuse')}>
          {whois.abuse.map((mail) => (
            <a key={mail} className="mr-3 text-accent hover:underline" href={`mailto:${mail}`}>
              {mail}
            </a>
          ))}
        </Row>
      )}
      {whois.hostnames.length > 0 && (
        <Row label={t('ipInfo.hostnames')}>
          <span className="font-mono text-xs">{whois.hostnames.join(', ')}</span>
        </Row>
      )}
      {(whois.registered || whois.updated) && (
        <Row label={t('ipInfo.dates')}>
          <span className="text-xs text-muted">
            {whois.registered && t('ipInfo.registered', { date: formatDate(whois.registered) })}
            {whois.registered && whois.updated && ' · '}
            {whois.updated && t('ipInfo.updated', { date: formatDate(whois.updated) })}
          </span>
        </Row>
      )}
      {whois.registry && <p className="pt-2 text-xs text-muted">{t('ipInfo.source', { registry: whois.registry })}</p>}
    </dl>
  );
}

// Who the address belongs to: local facts at once (GeoIP files, known ranges), the registry on click
export function IpIdentity({ ip }: Readonly<{ ip: string }>) {
  const { t } = useTranslation();
  const countryName = useCountryName();
  const local = useQuery({
    queryKey: ['ips', ip],
    queryFn: () => api.get<{ info: IpLocal }>(`/ips/${encodeURIComponent(ip)}`).then((r) => r.info),
    staleTime: 3600_000,
  });
  const whois = useMutation({
    mutationFn: () => api.get<{ whois: IpWhois }>(`/ips/${encodeURIComponent(ip)}/whois`).then((r) => r.whois),
  });
  const info = local.data;
  const geo = info?.geo;
  const where = [geo?.city, geo?.country ? countryName(geo.country) : null].filter(Boolean).join(', ');

  return (
    <Card>
      <ErrorText>{local.error && errorText(t, local.error)}</ErrorText>
      {info && (
        <div className="flex flex-wrap items-start gap-4">
          {geo?.country && <BigFlag code={geo.country} />}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{where || t('ipInfo.unknownPlace')}</span>
              <Badge tone={info.network.kind === 'public' ? 'neutral' : 'accent'}>
                {t(`allowlist.kind.${info.network.kind}`)}
              </Badge>
              {info.network.provider && <Badge tone="warn">{info.network.provider}</Badge>}
              {info.safe && <SafeBadge id={info.safe} />}
            </p>
            {geo?.org && (
              <p className="text-sm text-muted">
                {geo.org}
                {geo.asn && <span className="ml-1 font-mono text-xs">· AS{geo.asn}</span>}
              </p>
            )}
            {!geo && info.network.kind === 'public' && <p className="text-xs text-muted">{t('ipInfo.noGeo')}</p>}
          </div>
          {info.network.kind === 'public' && !whois.data && (
            <div className="flex flex-col items-end gap-1">
              <Button variant="secondary" size="sm" disabled={whois.isPending} onClick={() => whois.mutate()}>
                {whois.isPending ? t('ipInfo.asking') : t('ipInfo.whois')}
              </Button>
              <span className="max-w-64 text-right text-xs text-muted">{t('ipInfo.whoisHint')}</span>
            </div>
          )}
        </div>
      )}
      <ErrorText>{whois.error && errorText(t, whois.error)}</ErrorText>
      {whois.data && <WhoisDetails whois={whois.data} />}
    </Card>
  );
}
