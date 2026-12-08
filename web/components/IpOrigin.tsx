import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { IpGeo } from '../../shared/geoip.ts';
import type { SafeRangeId } from '../../shared/safeRanges.ts';

// Country flags as SVG files (flag-icons, MIT), bundled and served by BanviewR: nothing is fetched elsewhere.
// Only their URLs end up in the code (no-inline: never as data: in the bundle), each is downloaded when shown.
const FLAGS = import.meta.glob<string>('../../node_modules/flag-icons/flags/4x3/*.svg', {
  eager: true,
  query: '?no-inline',
  import: 'default',
});
export const flagUrl = (code: string) => FLAGS[`../../node_modules/flag-icons/flags/4x3/${code.toLowerCase()}.svg`];

export function Flag({ code }: { code: string }) {
  const url = flagUrl(code);
  // A code without a flag (reserved ranges, EU...): the letters, no broken image
  if (!url) return <span className="font-mono text-xs text-muted">{code.toUpperCase()}</span>;
  return (
    <img
      src={url}
      alt=""
      aria-hidden="true"
      loading="lazy"
      width={16}
      height={12}
      className="inline-block h-3 w-4 rounded-[2px] align-[-1px] ring-1 ring-black/20"
    />
  );
}

export function useCountryName() {
  const { i18n } = useTranslation();
  const names = useMemo(
    () => new Intl.DisplayNames([i18n.language], { type: 'region', fallback: 'code' }),
    [i18n.language],
  );
  return (code: string) => {
    try {
      return names.of(code) ?? code;
    } catch {
      return code;
    }
  };
}

// label: another text after the flag, such as "Paris, France"
export function CountryLabel({ code, label }: { code: string; label?: string }) {
  const countryName = useCountryName();
  return (
    <span className="whitespace-nowrap">
      <Flag code={code} /> {label ?? countryName(code)}
    </span>
  );
}

// A published CDN, public DNS or crawler range: a ban there is rarely what was meant
export function SafeBadge({ id }: Readonly<{ id: SafeRangeId }>) {
  const { t } = useTranslation();
  return (
    <span
      className="inline-block w-fit whitespace-nowrap rounded-full border border-warn/50 px-2 py-0.5 text-xs text-warn"
      title={t(`safeRanges.why.${id}`)}
    >
      ⚠ {t(`safeRanges.names.${id}`)}
    </span>
  );
}

// Country, then the network operator, then a published range it falls in. Empty when none is known.
export function IpOrigin({ geo, safe }: Readonly<{ geo: IpGeo; safe?: SafeRangeId | null }>) {
  if (!geo && !safe) return null;
  return (
    <span className="flex flex-col gap-0.5">
      {safe && <SafeBadge id={safe} />}
      {geo?.country && <CountryLabel code={geo.country} />}
      {geo?.org && (
        <span className="max-w-56 truncate text-xs text-muted" title={geo.asn ? `AS${geo.asn} ${geo.org}` : geo.org}>
          {geo.org}
        </span>
      )}
    </span>
  );
}
